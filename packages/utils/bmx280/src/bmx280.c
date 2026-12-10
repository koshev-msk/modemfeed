/*
 * bmx280 - read Bosch BMP280 / BME280 over Linux i2c-dev, print JSON.
 *
 * Build: cc -O2 -Wall -o bmx280 bmx280.c
 *        cc -O2 -Wall -DWITH_FTDI -o bmx280 bmx280.c -lftdi1   (adds -u)
 * Usage: bmx280 [-u] [-b bus] [-a addr]
 *   -u      talk through FT232H over USB (libftdi1, MPSSE bit-bang I2C)
 *           wiring: AD0 = SCL, AD1 + AD2 jumpered together = SDA
 *   -b N    i2c bus number, /dev/i2c-N (default 0)
 *   -a ADDR i2c address, 0x76 or 0x77 (default: try both)
 *
 * Output: {"chip":"BME280","temperature":23.1,"pressure":743.1,"humidity":41.2}
 *   temperature - degrees Celsius
 *   pressure    - mmHg
 *   humidity    - percent (null on BMP280, which has no humidity sensor)
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <sys/ioctl.h>
#include <linux/i2c-dev.h>

#define REG_ID        0xD0
#define REG_RESET     0xE0
#define REG_CTRL_HUM  0xF2
#define REG_STATUS    0xF3
#define REG_CTRL_MEAS 0xF4
#define REG_DATA      0xF7

#define PA_TO_MMHG    0.00750062

struct calib {
	uint16_t T1; int16_t T2, T3;
	uint16_t P1; int16_t P2, P3, P4, P5, P6, P7, P8, P9;
	uint8_t H1, H3; int16_t H2, H4, H5; int8_t H6;
};

static int usb, cur_addr;

#ifdef WITH_FTDI
#include <ftdi.h>

#define REP    8	/* set-bits repeats per clock phase, sets the bus speed */
#define SDA_IN 0x04	/* AD2 */

static struct ftdi_context *ftx;
static uint8_t ob[2048];
static int on;

/*
 * SCL = AD0 (push-pull), SDA = AD1 (open drain by hand: low = output low,
 * high = pin released), SDA readback = AD2.
 */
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

	ob[on++] = 0x87;	/* send immediate */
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

/* one clock pulse with SDA = sda; the line level is read at the end of the high phase */
static void bit_clk(int sda, int sample)
{
	pins(0, sda, REP);
	pins(1, sda, REP);
	if (sample)
		ob[on++] = 0x81;	/* read low byte pins */
	pins(0, sda, 1);
}

/* 0 on ACK, -1 on NACK or USB error */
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

static int i2c_rbyte(int nack)
{
	uint8_t r[8];
	int i, v = 0;

	for (i = 0; i < 8; i++)
		bit_clk(1, 1);
	bit_clk(nack, 0);
	if (flush(r, 8))
		return -1;
	for (i = 0; i < 8; i++)
		v = (v << 1) | !!(r[i] & SDA_IN);
	return v;
}

static int usb_rd(uint8_t reg, uint8_t *buf, int len)
{
	int i, v;

	i2c_start();
	if (i2c_wbyte(cur_addr << 1) || i2c_wbyte(reg))
		goto fail;
	i2c_start();
	if (i2c_wbyte(cur_addr << 1 | 1))
		goto fail;
	for (i = 0; i < len; i++) {
		v = i2c_rbyte(i == len - 1);
		if (v < 0)
			goto fail;
		buf[i] = v;
	}
	i2c_stop();
	return flush(NULL, 0);
fail:
	i2c_stop();
	flush(NULL, 0);
	return -1;
}

static int usb_wr(uint8_t reg, uint8_t val)
{
	int ret;

	i2c_start();
	ret = i2c_wbyte(cur_addr << 1) || i2c_wbyte(reg) || i2c_wbyte(val);
	i2c_stop();
	return (flush(NULL, 0) || ret) ? -1 : 0;
}

static int usb_open(void)
{
	uint8_t r[2];

	ftx = ftdi_new();
	if (!ftx)
		return -1;
	if (ftdi_usb_open(ftx, 0x0403, 0x6014) < 0) {
		fprintf(stderr, "ftdi: %s\n", ftdi_get_error_string(ftx));
		return -1;
	}
	ftdi_usb_reset(ftx);
	ftdi_usb_purge_buffers(ftx);
	ftdi_set_latency_timer(ftx, 1);
	ftdi_set_bitmode(ftx, 0, BITMODE_RESET);
	ftdi_set_bitmode(ftx, 0, BITMODE_MPSSE);

	/* bad command echo, proves that MPSSE answers */
	ob[on++] = 0xAA;
	if (flush(r, 2) || r[0] != 0xFA || r[1] != 0xAA) {
		fprintf(stderr, "ftdi: MPSSE does not respond\n");
		return -1;
	}
	ob[on++] = 0x85;	/* loopback off */
	pins(1, 1, 1);		/* bus idle */
	return flush(NULL, 0);
}

static void usb_close(void)
{
	ftdi_set_bitmode(ftx, 0, BITMODE_RESET);
	ftdi_usb_close(ftx);
	ftdi_free(ftx);
}
#else
static int usb_open(void)
{
	fprintf(stderr, "built without USB support, use -DWITH_FTDI\n");
	return -1;
}
static int usb_rd(uint8_t reg, uint8_t *buf, int len)
{
	(void)reg; (void)buf; (void)len;
	return -1;
}
static int usb_wr(uint8_t reg, uint8_t val)
{
	(void)reg; (void)val;
	return -1;
}
static void usb_close(void) { }
#endif

static int rd(int fd, uint8_t reg, uint8_t *buf, int len)
{
	if (usb)
		return usb_rd(reg, buf, len);
	if (write(fd, &reg, 1) != 1)
		return -1;
	return read(fd, buf, len) == len ? 0 : -1;
}

static int wr(int fd, uint8_t reg, uint8_t val)
{
	uint8_t b[2] = { reg, val };

	if (usb)
		return usb_wr(reg, val);
	return write(fd, b, 2) == 2 ? 0 : -1;
}

static uint16_t u16(const uint8_t *p) { return p[0] | (p[1] << 8); }
static int16_t  s16(const uint8_t *p) { return (int16_t)u16(p); }

static int load_calib(int fd, int bme, struct calib *c)
{
	uint8_t a[26], h[7];

	if (rd(fd, 0x88, a, 24))
		return -1;
	c->T1 = u16(a);      c->T2 = s16(a + 2);  c->T3 = s16(a + 4);
	c->P1 = u16(a + 6);  c->P2 = s16(a + 8);  c->P3 = s16(a + 10);
	c->P4 = s16(a + 12); c->P5 = s16(a + 14); c->P6 = s16(a + 16);
	c->P7 = s16(a + 18); c->P8 = s16(a + 20); c->P9 = s16(a + 22);

	if (!bme)
		return 0;

	if (rd(fd, 0xA1, a, 1) || rd(fd, 0xE1, h, 7))
		return -1;
	c->H1 = a[0];
	c->H2 = s16(h);
	c->H3 = h[2];
	c->H4 = (int16_t)(((int8_t)h[3] * 16) | (h[4] & 0x0F));
	c->H5 = (int16_t)(((int8_t)h[5] * 16) | (h[4] >> 4));
	c->H6 = (int8_t)h[6];
	return 0;
}

/* Bosch datasheet floating point compensation */
static double comp_temp(const struct calib *c, int32_t adc, double *t_fine)
{
	double v1 = (adc / 16384.0 - c->T1 / 1024.0) * c->T2;
	double d = adc / 131072.0 - c->T1 / 8192.0;
	double v2 = d * d * c->T3;

	*t_fine = v1 + v2;
	return *t_fine / 5120.0;
}

static double comp_press(const struct calib *c, int32_t adc, double t_fine)
{
	double v1 = t_fine / 2.0 - 64000.0;
	double v2 = v1 * v1 * c->P6 / 32768.0;
	double p;

	v2 += v1 * c->P5 * 2.0;
	v2 = v2 / 4.0 + c->P4 * 65536.0;
	v1 = (c->P3 * v1 * v1 / 524288.0 + c->P2 * v1) / 524288.0;
	v1 = (1.0 + v1 / 32768.0) * c->P1;
	if (v1 == 0.0)
		return 0.0;
	p = 1048576.0 - adc;
	p = (p - v2 / 4096.0) * 6250.0 / v1;
	v1 = c->P9 * p * p / 2147483648.0;
	v2 = p * c->P8 / 32768.0;
	return p + (v1 + v2 + c->P7) / 16.0; /* Pa */
}

static double comp_hum(const struct calib *c, int32_t adc, double t_fine)
{
	double h = t_fine - 76800.0;

	h = (adc - (c->H4 * 64.0 + c->H5 / 16384.0 * h)) *
	    (c->H2 / 65536.0 * (1.0 + c->H6 / 67108864.0 * h *
	     (1.0 + c->H3 / 67108864.0 * h)));
	h *= 1.0 - c->H1 * h / 524288.0;
	if (h > 100.0)
		h = 100.0;
	if (h < 0.0)
		h = 0.0;
	return h;
}

static int probe(int fd, int addr, uint8_t *id)
{
	if (usb)
		cur_addr = addr;
	else if (ioctl(fd, I2C_SLAVE, addr) < 0)
		return -1;
	if (rd(fd, REG_ID, id, 1))
		return -1;
	return (*id == 0x58 || *id == 0x56 || *id == 0x57 || *id == 0x60) ? 0 : -1;
}

int main(int argc, char **argv)
{
	int bus = 0, addr = 0, opt, fd, bme, i;
	uint8_t id = 0, d[8], st;
	struct calib c;
	char path[32];
	double t, t_fine, p, h = 0;

	while ((opt = getopt(argc, argv, "b:a:u")) != -1) {
		switch (opt) {
		case 'b': bus = atoi(optarg); break;
		case 'a': addr = (int)strtol(optarg, NULL, 0); break;
		case 'u': usb = 1; break;
		default:
			fprintf(stderr, "usage: %s [-u] [-b bus] [-a addr]\n", argv[0]);
			return 2;
		}
	}

	if (usb) {
		fd = -1;
		strcpy(path, "usb");
		if (usb_open())
			return 1;
	} else {
		snprintf(path, sizeof(path), "/dev/i2c-%d", bus);
		fd = open(path, O_RDWR);
		if (fd < 0) {
			perror(path);
			return 1;
		}
	}

	if (addr) {
		if (probe(fd, addr, &id))
			addr = 0;
	} else if (!probe(fd, 0x76, &id)) {
		addr = 0x76;
	} else if (!probe(fd, 0x77, &id)) {
		addr = 0x77;
	}
	if (!addr) {
		fprintf(stderr, "BMP280/BME280 not found on %s\n", path);
		return 1;
	}
	bme = (id == 0x60);

	memset(&c, 0, sizeof(c));
	if (load_calib(fd, bme, &c)) {
		fprintf(stderr, "calibration read failed\n");
		return 1;
	}

	/* forced mode, x1 oversampling for all channels */
	if ((bme && wr(fd, REG_CTRL_HUM, 0x01)) || wr(fd, REG_CTRL_MEAS, 0x25)) {
		fprintf(stderr, "config write failed\n");
		return 1;
	}
	usleep(15000);
	for (i = 0; i < 50; i++) {
		if (rd(fd, REG_STATUS, &st, 1))
			return 1;
		if (!(st & 0x08))
			break;
		usleep(2000);
	}

	if (rd(fd, REG_DATA, d, bme ? 8 : 6)) {
		fprintf(stderr, "data read failed\n");
		return 1;
	}

	t = comp_temp(&c, (d[3] << 12) | (d[4] << 4) | (d[5] >> 4), &t_fine);
	p = comp_press(&c, (d[0] << 12) | (d[1] << 4) | (d[2] >> 4), t_fine);
	if (bme)
		h = comp_hum(&c, (d[6] << 8) | d[7], t_fine);

	printf("{\"chip\":\"%s\",\"temperature\":%.2f,\"pressure\":%.2f,\"humidity\":",
	       bme ? "BME280" : "BMP280", t, p * PA_TO_MMHG);
	if (bme)
		printf("%.2f}\n", h);
	else
		printf("null}\n");

	if (usb)
		usb_close();
	else
		close(fd);
	return 0;
}
