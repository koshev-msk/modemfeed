/*
 * lcd - output text to LCD1602 / LCD1604 via PCF8574 I2C adapter,
 *       using /dev/i2c-N or FT232H (libftdi1) as USB-I2C bridge.
 *
 * Build: cc -O2 -Wall -o lcd lcd.c
 *        cc -O2 -Wall -DWITH_FTDI -o lcd lcd.c -lftdi1
 *
 * Usage: lcd [-u [bus:dev]] [-B bus] [-d addr] [-r rows]
 *            [-t N#text] [-t #text] [-t text] [-c] [-h]
 *
 *   -u [bus:dev]  use FT232H over USB (libftdi1, MPSSE bit-bang I2C)
 *                 wiring: AD0 = SCL, AD1 + AD2 jumpered together = SDA
 *   -B bus        i2c bus number, /dev/i2c-N (default 0)
 *   -d addr       PCF8574 i2c address (default 0x27)
 *   -r rows       display rows: 2 (LCD1602) or 4 (LCD1604), default 2
 *   -t N#text     text for line N (0-based), e.g. -t "0#Hello"
 *   -t #text      auto-wrap text into 16-char chunks on free lines
 *   -t text       same as -t #text
 *   -c            clear display before writing
 *   -h            show help
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <getopt.h>
#include <sys/ioctl.h>
#include <linux/i2c-dev.h>

/* PCF8574 -> LCD pin mapping (4-bit mode) */
#define LCD_RS        0x01
#define LCD_RW        0x02
#define LCD_EN        0x04
#define LCD_BACKLIGHT 0x08

#define MAX_LINES 4
#define COLS      16

static int usb, cur_addr;

#ifdef WITH_FTDI
#include <ftdi.h>

#define REP    8
#define SDA_IN 0x04

static struct ftdi_context *ftx;
static uint8_t ob[2048];
static int on;

static void pins(int scl, int sda, int n)
{
	while (n--) {
		ob[on++] = 0x80;
		ob[on++] = scl ? 0x01 : 0x00;
		ob[on++] = sda ? 0x01 : 0x03;
	}
}

static int flush(uint8_t *rsp, int n)
{
	int len, got = 0, r, tries = 0;

	ob[on++] = 0x87;
	len = on;
	on = 0;
	if (ftdi_write_data(ftx, ob, len) != len)
		return -1;
	while (got < n && tries < 100) {
		r = ftdi_read_data(ftx, rsp + got, n - got);
		if (r < 0)
			return -1;
		if (r)
			got += r;
		else
			tries++;
	}
	return got == n ? 0 : -1;
}

static void i2c_start(void)
{
	pins(1, 1, REP);
	pins(1, 0, REP);
	pins(0, 0, REP);
}

static void i2c_stop(void)
{
	pins(0, 0, REP);
	pins(1, 0, REP);
	pins(1, 1, REP);
}

static void bit_clk(int sda, int sample)
{
	pins(0, sda, REP);
	pins(1, sda, REP);
	if (sample)
		ob[on++] = 0x81;
	pins(0, sda, 1);
}

static int i2c_wbyte(int v)
{
	uint8_t r;
	int i;

	for (i = 7; i >= 0; i--)
		bit_clk((v >> i) & 1, 0);
	bit_clk(1, 1);
	if (flush(&r, 1))
		return -1;
	return (r & SDA_IN) ? -1 : 0;
}

static int usb_wr_byte(uint8_t val)
{
	int ret;

	i2c_start();
	ret = i2c_wbyte(cur_addr << 1) || i2c_wbyte(val);
	i2c_stop();
	return (flush(NULL, 0) || ret) ? -1 : 0;
}

static int usb_open(int bus, int dev)
{
	uint8_t r[2];

	ftx = ftdi_new();
	if (!ftx)
		return -1;
	if (bus >= 0 && dev >= 0) {
		if (ftdi_usb_open_bus_addr(ftx, bus, dev) < 0) {
			fprintf(stderr, "ftdi: %s\n", ftdi_get_error_string(ftx));
			return -1;
		}
	} else {
		if (ftdi_usb_open(ftx, 0x0403, 0x6014) < 0) {
			fprintf(stderr, "ftdi: %s\n", ftdi_get_error_string(ftx));
			return -1;
		}
	}
	ftdi_usb_reset(ftx);
	ftdi_usb_purge_buffers(ftx);
	ftdi_set_latency_timer(ftx, 1);
	ftdi_set_bitmode(ftx, 0, BITMODE_RESET);
	ftdi_set_bitmode(ftx, 0, BITMODE_MPSSE);

	ob[on++] = 0xAA;
	if (flush(r, 2) || r[0] != 0xFA || r[1] != 0xAA) {
		fprintf(stderr, "ftdi: MPSSE does not respond\n");
		return -1;
	}
	ob[on++] = 0x85;
	pins(1, 1, 1);
	return flush(NULL, 0);
}

static void usb_close(void)
{
	ftdi_set_bitmode(ftx, 0, BITMODE_RESET);
	ftdi_usb_close(ftx);
	ftdi_free(ftx);
}
#else
static int usb_open(int bus, int dev)
{
	(void)bus; (void)dev;
	fprintf(stderr, "built without USB support, use -DWITH_FTDI\n");
	return -1;
}
static int usb_wr_byte(uint8_t val)
{
	(void)val;
	return -1;
}
static void usb_close(void) { }
#endif

static int i2c_wr_byte(int fd, uint8_t val)
{
	if (usb)
		return usb_wr_byte(val);
	return write(fd, &val, 1) == 1 ? 0 : -1;
}

static int lcd_send_nibble(int fd, uint8_t nibble, uint8_t flags)
{
	uint8_t b;

	b = (nibble & 0xF0) | flags | LCD_EN | LCD_BACKLIGHT;
	if (i2c_wr_byte(fd, b))
		return -1;
	usleep(1);

	b = (nibble & 0xF0) | flags | LCD_BACKLIGHT;
	if (i2c_wr_byte(fd, b))
		return -1;
	usleep(50);
	return 0;
}

static int lcd_send_byte(int fd, uint8_t val, uint8_t rs)
{
	uint8_t flags = rs ? LCD_RS : 0;

	if (lcd_send_nibble(fd, val & 0xF0, flags))
		return -1;
	if (lcd_send_nibble(fd, (val << 4) & 0xF0, flags))
		return -1;
	return 0;
}

static int lcd_cmd(int fd, uint8_t cmd)
{
	return lcd_send_byte(fd, cmd, 0);
}

static int lcd_data(int fd, uint8_t data)
{
	return lcd_send_byte(fd, data, 1);
}

static int lcd_init(int fd)
{
	usleep(50000);

	lcd_send_nibble(fd, 0x30, 0);
	usleep(5000);
	lcd_send_nibble(fd, 0x30, 0);
	usleep(5000);
	lcd_send_nibble(fd, 0x30, 0);
	usleep(5000);
	lcd_send_nibble(fd, 0x20, 0);
	usleep(5000);

	if (lcd_cmd(fd, 0x28))
		return -1;
	if (lcd_cmd(fd, 0x08))
		return -1;
	if (lcd_cmd(fd, 0x01))
		return -1;
	usleep(2000);
	if (lcd_cmd(fd, 0x06))
		return -1;
	if (lcd_cmd(fd, 0x0C))
		return -1;
	return 0;
}

static int lcd_clear(int fd)
{
	if (lcd_cmd(fd, 0x01))
		return -1;
	usleep(2000);
	return 0;
}

/*
 * HD44780 DDRAM row base addresses.
 * 1602: rows 0,1 -> 0x00, 0x40
 * 1604: rows 0,1,2,3 -> 0x00, 0x40, 0x10, 0x50
 */
static const uint8_t row_base[4] = { 0x00, 0x40, 0x10, 0x50 };

static int lcd_set_cursor(int fd, int row, int col)
{
	if (row < 0 || row > 3)
		return -1;
	if (lcd_cmd(fd, 0x80 | row_base[row] | (col & 0x0F)))
		return -1;
	return 0;
}

static int lcd_print(int fd, const char *s)
{
	while (*s) {
		if (lcd_data(fd, (uint8_t)*s))
			return -1;
		s++;
	}
	return 0;
}

static void usage(const char *prog)
{
	fprintf(stderr,
"Usage: %s [options]\n"
"\n"
"Drive an HD44780-compatible LCD (LCD1602 or LCD1604) over I2C\n"
"through a PCF8574 backpack. Transport is /dev/i2c-N by default,\n"
"or an FT232H USB-I2C bridge with -u.\n"
"\n"
"Options:\n"
"  -u [bus:dev]  Use FT232H over USB (libftdi1, MPSSE bit-bang I2C).\n"
"                Optional bus:dev selects a specific device, e.g. -u 1:4.\n"
"                Without it the first 0403:6014 device is opened.\n"
"                Wiring: AD0 = SCL, AD1+AD2 jumpered = SDA.\n"
"  -B bus        I2C bus number: /dev/i2c-<bus>. Default 0.\n"
"                Ignored when -u is given.\n"
"  -d addr       PCF8574 I2C address, hex or decimal (0x27 or 39).\n"
"                Default 0x27. Common: 0x27 (TI PCF8574T),\n"
"                0x3F (NXP PCF8574AT).\n"
"  -r rows       Number of display rows: 2 for LCD1602 (default),\n"
"                4 for LCD1604.\n"
"  -t N#text     Write text to line N (0-based). Examples:\n"
"                  -t \"0#Hello\"    line 0 = \"Hello\"\n"
"                  -t \"2#1604\"     line 2 = \"1604\"\n"
"                Can be repeated. Only the first '#' is a separator;\n"
"                further '#' are part of the text. Text longer than\n"
"                %d chars is truncated with a warning.\n"
"  -t #text      Auto-wrap: split text into %d-char chunks and place\n"
"                them on successive free lines (lines not already\n"
"                filled by -t N#text). Truncated to row count.\n"
"  -t text       Same as -t #text: no '#' means auto-wrap of the whole\n"
"                argument.\n"
"  -c            Clear display before writing.\n"
"  -h            Show this help and exit.\n"
"\n"
"Examples:\n"
"  %s -t \"0#Hello\" -t \"1#world\"\n"
"  %s -r 4 -t \"0#Hello\" -t \"1#world\" -t \"2#1604\" -t \"3#display\"\n"
"  %s -t \"This text wraps to the second line\"\n"
"  %s -r 4 -t \"0123456789abcdefWXYZ\"\n"
"  %s -u -t \"0#FT232H\" -t \"1#MPSSE\"\n"
"\n"
"Exit status:\n"
"  0  success\n"
"  1  transport or LCD communication error\n"
"  2  command-line argument error\n",
		prog, COLS, COLS,
		prog, prog, prog, prog, prog);
}

/*
 * Parse "N#text", "#text" or "text".
 *   "0#Hello"  -> row 0, text "Hello"
 *   "#Hello"   -> row -1 (auto-wrap), text "Hello"
 *   "Hello"    -> row -1 (auto-wrap), text "Hello"
 * Returns 0 on ok, -1 on bad N.
 */
static int parse_t(const char *arg, int *row, const char **text)
{
	const char *hash = strchr(arg, '#');

	if (!hash) {
		*row = -1;
		*text = arg;
		return 0;
	}
	if (hash == arg) {
		*row = -1;
		*text = hash + 1;
		return 0;
	}
	{
		char *end;
		long v = strtol(arg, &end, 10);
		if (end != hash || v < 0 || v >= MAX_LINES)
			return -1;
		*row = (int)v;
		*text = hash + 1;
	}
	return 0;
}

int main(int argc, char **argv)
{
	int bus = 0, addr = 0x27, rows = 2, fd = -1;
	int usb_bus = -1, usb_dev = -1;
	const char *lines[MAX_LINES] = { NULL, NULL, NULL, NULL };
	int do_clear = 0;
	char path[32];
	int i;

	static const struct option longopts[] = {
		{ "usb",   optional_argument, NULL, 'u' },
		{ "bus",   required_argument, NULL, 'B' },
		{ "addr",  required_argument, NULL, 'd' },
		{ "rows",  required_argument, NULL, 'r' },
		{ "text",  required_argument, NULL, 't' },
		{ "clear", no_argument,       NULL, 'c' },
		{ "help",  no_argument,       NULL, 'h' },
		{ NULL, 0, NULL, 0 }
	};

	while ((i = getopt_long(argc, argv, "u::B:d:r:t:ch",
	                        longopts, NULL)) != -1) {
		switch (i) {
		case 'u':
			usb = 1;
			if (optarg) {
				if (sscanf(optarg, "%d:%d", &usb_bus, &usb_dev) != 2) {
					fprintf(stderr, "%s: -u expects bus:dev, got '%s'\n",
						argv[0], optarg);
					usage(argv[0]);
					return 2;
				}
			}
			break;
		case 'B':
			bus = atoi(optarg);
			break;
		case 'd':
			addr = (int)strtol(optarg, NULL, 0);
			break;
		case 'r':
			rows = atoi(optarg);
			if (rows != 2 && rows != 4) {
				fprintf(stderr, "%s: -r expects 2 or 4, got '%s'\n",
					argv[0], optarg);
				usage(argv[0]);
				return 2;
			}
			break;
		case 't': {
			int row;
			const char *txt;
			if (parse_t(optarg, &row, &txt)) {
				fprintf(stderr,
					"%s: -t expects N#text or text, got '%s'\n",
					argv[0], optarg);
				usage(argv[0]);
				return 2;
			}
			if (row >= 0) {
				lines[row] = txt;
			} else {
				int start = 0, len = (int)strlen(txt), pos = 0;
				while (start < MAX_LINES && lines[start])
					start++;
				while (pos < len && start < MAX_LINES) {
					static char buf[MAX_LINES][COLS + 1];
					int n = len - pos;
					if (n > COLS)
						n = COLS;
					memcpy(buf[start], txt + pos, n);
					buf[start][n] = '\0';
					lines[start] = buf[start];
					pos += n;
					start++;
				}
				if (pos < len)
					fprintf(stderr,
						"%s: text truncated to %d rows\n",
						argv[0], rows);
			}
			break;
		}
		case 'c':
			do_clear = 1;
			break;
		case 'h':
			usage(argv[0]);
			return 0;
		default:
			usage(argv[0]);
			return 2;
		}
	}

	if (optind < argc) {
		fprintf(stderr, "%s: unexpected argument '%s'\n",
			argv[0], argv[optind]);
		usage(argv[0]);
		return 2;
	}

	for (i = 0; i < MAX_LINES; i++) {
		if (lines[i] && i >= rows) {
			fprintf(stderr,
				"%s: -t %d#... given but display has only %d rows\n",
				argv[0], i, rows);
			return 2;
		}
		if (lines[i] && strlen(lines[i]) > COLS)
			fprintf(stderr,
				"%s: line %d exceeds %d chars, will be truncated\n",
				argv[0], i, COLS);
	}

	if (usb) {
		cur_addr = addr;
		if (usb_open(usb_bus, usb_dev))
			return 1;
	} else {
		snprintf(path, sizeof(path), "/dev/i2c-%d", bus);
		fd = open(path, O_RDWR);
		if (fd < 0) {
			perror(path);
			return 1;
		}
		if (ioctl(fd, I2C_SLAVE, addr) < 0) {
			perror("ioctl I2C_SLAVE");
			close(fd);
			return 1;
		}
	}

	if (lcd_init(fd)) {
		fprintf(stderr, "lcd: init failed\n");
		goto fail;
	}

	if (rows == 4) {
		if (lcd_cmd(fd, 0x28)) {
			fprintf(stderr, "lcd: 4-line mode set failed\n");
			goto fail;
		}
		usleep(2000);
	}

	if (do_clear) {
		if (lcd_clear(fd)) {
			fprintf(stderr, "lcd: clear failed\n");
			goto fail;
		}
	}

	for (i = 0; i < MAX_LINES && i < rows; i++) {
		if (!lines[i])
			continue;
		if (lcd_set_cursor(fd, i, 0) || lcd_print(fd, lines[i])) {
			fprintf(stderr, "lcd: write line %d failed\n", i);
			goto fail;
		}
	}

	if (usb)
		usb_close();
	else
		close(fd);
	return 0;

fail:
	if (usb)
		usb_close();
	else if (fd >= 0)
		close(fd);
	return 1;
}