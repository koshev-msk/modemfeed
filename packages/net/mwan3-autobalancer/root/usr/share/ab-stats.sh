#!/bin/sh
# ab-stats.sh: statistics collector for mwan3-autobalancer. One CSV line per probe.
#   cron:  * * * * * /usr/share/ab-stats.sh >/dev/null 2>&1
#   run: sh ab-stats.sh        (one check)      sh ab-stats.sh loop   (check in INTERVAL s)
# Result in /tmp (RAM), up to MAXLINES lines.

OUT=${OUT:-/tmp/ab-stats.csv}
INTERVAL=${INTERVAL:-60}
MAXLINES=${MAXLINES:-8000}           #  approximately 5 days at 60s step
SLACK=${SLACK:-200}                  # truncate, if lines above MAXLINES + SLACK
POLICY=${POLICY:-$(uci -q get mwan3_autobalancer.main.policy 2>/dev/null)}
POLICY=${POLICY:-balanced}
CHAIN=${CHAIN:-mwan3_policy_$POLICY}
MMX_MASK=${MMX_MASK:-$(uci -q get mwan3.globals.mmx_mask 2>/dev/null)}
MMX_MASK=${MMX_MASK:-0x3f00}

# PAIRS="logical:device ...". If not overridden, derive from the policy members.
if [ -z "$PAIRS" ] && [ -f /lib/functions.sh ]; then
	PAIRS=$(
		. /lib/functions.sh 2>/dev/null
		config_load mwan3 2>/dev/null
		_pairs=
		collect_pair() {
			local m="$1" iface st dev
			config_get iface "$m" interface
			[ -n "$iface" ] || return 0
			st=$(ubus call "network.interface.$iface" status 2>/dev/null)
			dev=$(jsonfilter -s "$st" -e '@.l3_device' 2>/dev/null)
			[ -n "$dev" ] || dev=$(jsonfilter -s "$st" -e '@.device' 2>/dev/null)
			[ -n "$dev" ] || return 0
			case " $_pairs " in
				*" $iface:$dev "*) ;;
				*) _pairs="$_pairs${_pairs:+ }$iface:$dev" ;;
			esac
		}
		config_list_foreach "$POLICY" use_member collect_pair
		echo "$_pairs"
	)
fi
PAIRS=${PAIRS:-"modem1:wwan0 modem2:wwan1"}   #  fallback: mwan3 logical_iface:physical_iface

chain_state() {   # "mod/width:width" per vmap rule joined by "|"; "-" if no vmap
	nft list chain inet mwan3 "$CHAIN" 2>/dev/null | awk '
		/vmap/ {
			m = ""; for (i = 1; i <= NF; i++) if ($i == "mod") m = $(i + 1)
			s = $0; sub(/.*\{/, "", s); n = split(s, p, ","); w = ""
			for (i = 1; i <= n; i++) {
				split(p[i], r, " "); t = r[1]
				if (t ~ /^[0-9]+-[0-9]+$/) { split(t, q, "-"); x = q[2] - q[1] + 1 } else x = 1
				w = w (w == "" ? "" : ":") x
			}
			rec = rec (rec == "" ? "" : "|") m "/" w
			found = 1
		}
		END { print (found ? rec : "-") }'
}

ct_marks() {      # connections per interface id according to mmx_mask: "2=130;3=118"
	_mask_dec=$((MMX_MASK + 0))
	cat /proc/net/nf_conntrack 2>/dev/null | awk -v mask="$_mask_dec" '
		function idof(mark,    b, bv, id) {
			id = 0; bv = 0
			for (b = 0; b < 32; b++) {
				if (int(mask / (2 ^ b)) % 2 == 1) {
					if (int(mark / (2 ^ b)) % 2 == 1) id += 2 ^ bv
					bv++
				}
			}
			return id
		}
		BEGIN {
			bits = 0
			for (b = 0; b < 32; b++) if (int(mask / (2 ^ b)) % 2 == 1) bits++
			maxid = int(2 ^ bits) - 1
		}
		{ for (i = 1; i <= NF; i++) if ($i ~ /^mark=/) {
			id = idof(substr($i, 6) + 0); if (id > 0) c[id]++ } }
		END { o = ""; for (k = 1; k <= maxid; k++) if (c[k]) o = o (o == "" ? "" : ";") k "=" c[k]; print (o == "" ? "-" : o) }'
}

daemon_cost() {   # "RSS_kB,cpu_ticks" mwan3-autobalancer daemon
	pid=
	for p in /proc/[0-9]*; do
		case "$(tr '\0' ' ' < "$p/cmdline" 2>/dev/null)" in
			*mwan3-autobalancer*run*) pid=${p#/proc/}; break ;;
		esac
	done
	[ -n "$pid" ] || { echo ","; return; }
	rss=$(awk '/VmRSS/ { print $2 }' /proc/$pid/status 2>/dev/null)
	cpu=$(awk '{ print $14 + $15 }' /proc/$pid/stat 2>/dev/null)
	echo "$rss,$cpu"
}

header() {
	h="epoch,time,chain,conns,rss_kb,cpu_ticks"
	for pr in $PAIRS; do i=${pr%%:*}; h="$h,$i.status,$i.latency,$i.loss,$i.rx,$i.tx"; done
	echo "$h"
}

row() {
	J=$(ubus call mwan3 status '{"section":"interfaces"}' 2>/dev/null)
	r="$(date +%s),$(date '+%Y-%m-%dT%H:%M:%S'),$(chain_state),$(ct_marks),$(daemon_cost)"
	for pr in $PAIRS; do
		i=${pr%%:*}; d=${pr##*:}
		st=$(jsonfilter -s "$J" -e "@.interfaces.$i.status" 2>/dev/null)
		la=$(jsonfilter -s "$J" -e "@.interfaces.$i.track_ip[0].latency" 2>/dev/null)
		lo=$(jsonfilter -s "$J" -e "@.interfaces.$i.track_ip[0].packetloss" 2>/dev/null)
		rx=$(cat /sys/class/net/$d/statistics/rx_bytes 2>/dev/null)
		tx=$(cat /sys/class/net/$d/statistics/tx_bytes 2>/dev/null)
		r="$r,$st,$la,$lo,$rx,$tx"
	done
	echo "$r" >> "$OUT"
}

trim() {
	[ "$(wc -l < "$OUT")" -gt $((MAXLINES + SLACK)) ] || return 0
	tail -n "$MAXLINES" "$OUT" > "$OUT.tmp" && cat "$OUT.tmp" > "$OUT"
	rm -f "$OUT.tmp"
}

sample() {
	[ -s "$OUT" ] || header > "$OUT"
	row
	trim
}

if [ "$1" = loop ]; then
	while :; do sample; sleep "$INTERVAL"; done
else
	sample
fi
