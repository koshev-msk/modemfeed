#!/bin/sh

[ -n "$INCLUDE_ONLY" ] || {
	. /lib/functions.sh
	. /lib/functions/network.sh
	. ../netifd-proto.sh
	init_proto "$@"
}

proto_h2s_init_config() {
	no_device=1
	available=1

        proto_config_add_array "ipaddr:list(string)"
        proto_config_add_array "gateway:list(string)"
	proto_config_add_boolean use_socket
	proto_config_add_string socket
	proto_config_add_string server
	proto_config_add_int port
	proto_config_add_string username
	proto_config_add_string password
	proto_config_add_string udp
	proto_config_add_int udp_new_timeout
	proto_config_add_int mtu
	proto_config_add_string log_level
	proto_config_add_int mark
	proto_config_add_boolean tcp_fast_open
	proto_config_add_boolean mapdns
	proto_config_add_string mapdns_listen
	proto_config_add_string mapdns_network
	proto_config_add_int mapdns_cache_size

	proto_config_add_defaults
}

# Write a YAML single-quoted scalar.
# In YAML, a single quote inside a single-quoted scalar is doubled.
h2s_yaml_quote() {
	printf "'"
	printf '%s' "$1" | sed "s/'/''/g"
	printf "'"
}

# Convert a prefix length (0-32) to a dotted IPv4 netmask.
h2s_prefix2mask() {
	local p="$1" i=0 o mask=""

	while [ "$i" -lt 4 ]; do
		if [ "$p" -ge 8 ]; then
			o=255
			p=$((p - 8))
		else
			o=$((256 - (1 << (8 - p))))
			p=0
		fi
		mask="${mask:+$mask.}$o"
		i=$((i + 1))
	done

	printf '%s' "$mask"
}

proto_h2s_setup() {
	local interface="$1"
	local server port username password use_socket socket
	local udp udp_new_timeout mtu log_level mark tcp_fast_open
	local mapdns mapdns_listen mapdns_network mapdns_cache_size
	local mapdns_address mapdns_port mapdns_prefix mapdns_netmask
	local ipaddrs gateways a ad m g src4
	local config i

	json_get_values ipaddrs ipaddr
	json_get_values gateways gateway
	json_get_var use_socket use_socket
	json_get_var socket socket
	json_get_var server server
	json_get_var port port
	json_get_var username username
	json_get_var password password
	json_get_var udp udp
	json_get_var udp_new_timeout udp_new_timeout
	json_get_var mtu mtu
	json_get_var log_level log_level
	json_get_var mark mark
	json_get_var tcp_fast_open tcp_fast_open
	json_get_var mapdns mapdns
	json_get_var mapdns_listen mapdns_listen
	json_get_var mapdns_network mapdns_network
	json_get_var mapdns_cache_size mapdns_cache_size

	local ipaddr_type
	json_get_type ipaddr_type ipaddr

	# Hev uses the logical interface name as its TUN device name.
	if [ "${#interface}" -gt 15 ]; then
		proto_notify_error "$interface" INVALID_INTERFACE_NAME
		return 1
	fi

	case "$interface" in
		""|*[!a-zA-Z0-9_.-]*)
			proto_notify_error "$interface" INVALID_INTERFACE_NAME
			return 1
			;;
	esac

	if [ "$use_socket" = "1" ]; then
		case "$socket" in
			/*)
				port=0
				server=$socket
				;;
			*)
				proto_notify_error "$interface" INVALID_SOCKET
				return 1
				;;
		esac
	else
		[ -n "$server" ] || {
			proto_notify_error "$interface" SERVER_MISSING
			return 1
		}

		case "$port" in
			""|*[!0-9]*)
				proto_notify_error "$interface" INVALID_PORT
				return 1
				;;
		esac

		[ "$port" -ge 1 ] && [ "$port" -le 65535 ] || {
			proto_notify_error "$interface" INVALID_PORT
			return 1
		}
	fi

	if [ -n "$username" ] && [ -z "$password" ] ||
	   [ -z "$username" ] && [ -n "$password" ]; then
		proto_notify_error "$interface" INVALID_AUTH
		return 1
	fi

	[ -n "$udp" ] || udp="udp"
	case "$udp" in
		tcp|udp) ;;
		*)
			proto_notify_error "$interface" INVALID_UDP_MODE
			return 1
			;;
	esac

	case "$udp_new_timeout" in
		*[!0-9]*)
			proto_notify_error "$interface" INVALID_UDP_NEW_TIMEOUT
			return 1
			;;
	esac

	[ -n "$mtu" ] || mtu=8500
	case "$mtu" in
		*[!0-9]*|"")
			proto_notify_error "$interface" INVALID_MTU
			return 1
			;;
	esac

	if [ "$mapdns" = "1" ]; then
		[ -n "$mapdns_listen" ] || mapdns_listen="198.18.0.2:53"
		[ -n "$mapdns_network" ] || mapdns_network="100.64.0.0/10"
		[ -n "$mapdns_cache_size" ] || mapdns_cache_size=10000

		case "$mapdns_listen" in
			*:*)
				mapdns_address="${mapdns_listen%:*}"
				mapdns_port="${mapdns_listen##*:}"
				;;
			*)
				mapdns_address="$mapdns_listen"
				mapdns_port=53
				;;
		esac

		case "$mapdns_network" in
			*/*) ;;
			*)
				proto_notify_error "$interface" INVALID_MAPDNS
				return 1
				;;
		esac
		mapdns_prefix="${mapdns_network#*/}"
		mapdns_network="${mapdns_network%%/*}"

		case "$mapdns_address$mapdns_network" in
			*[!0-9.]*)
				proto_notify_error "$interface" INVALID_MAPDNS
				return 1
				;;
		esac

		case "$mapdns_port:$mapdns_prefix:$mapdns_cache_size" in
			*[!0-9:]*|:*|*::*|*:)
				proto_notify_error "$interface" INVALID_MAPDNS
				return 1
				;;
		esac

		[ "$mapdns_port" -ge 1 ] && [ "$mapdns_port" -le 65535 ] &&
		[ "$mapdns_prefix" -le 32 ] || {
			proto_notify_error "$interface" INVALID_MAPDNS
			return 1
		}

		mapdns_netmask="$(h2s_prefix2mask "$mapdns_prefix")"
	fi

	[ -n "$log_level" ] || log_level="warn"
	case "$log_level" in
		debug|info|warn|error) ;;
		*)
			proto_notify_error "$interface" INVALID_LOG_LEVEL
			return 1
			;;
	esac

	config="/var/run/hev-${interface}.yml"

	umask 077
	mkdir -p /var/run || {
		proto_notify_error "$interface" CONFIG_DIR_FAILED
		return 1
	}

	{
		cat <<EOF
tunnel:
  name: $(h2s_yaml_quote "$interface")
  mtu: $mtu

socks5:
  address: $(h2s_yaml_quote "$server")
  port: $port
  udp: $(h2s_yaml_quote "$udp")
EOF

		if [ -n "$username" ]; then
			printf '  username: '
			h2s_yaml_quote "$username"
			printf '\n  password: '
			h2s_yaml_quote "$password"
			printf '\n'
		fi

		if [ -n "$mark" ]; then
			case "$mark" in
				*[!0-9]*)
					exit 1
					;;
			esac
			printf '  mark: %s\n' "$mark"
		fi

		if [ "$tcp_fast_open" = "1" ]; then
			printf '  tcp-fastopen: true\n'
		fi

		if [ "$mapdns" = "1" ]; then
			printf '\nmapdns:\n'
			printf '  address: %s\n' "$mapdns_address"
			printf '  port: %s\n' "$mapdns_port"
			printf '  network: %s\n' "$mapdns_network"
			printf '  netmask: %s\n' "$mapdns_netmask"
			printf '  cache-size: %s\n' "$mapdns_cache_size"
		fi

		cat <<EOF

misc:
  log-level: $(h2s_yaml_quote "$log_level")
EOF

		if [ -n "$udp_new_timeout" ]; then
			printf '  udp-new-timeout: %s\n' "$udp_new_timeout"
		fi
	} > "$config" || {
		rm -f "$config"
		proto_notify_error "$interface" CONFIG_WRITE_FAILED
		return 1
	}

	# Hev must stay in foreground: do not configure misc.pid-file.
	proto_run_command "$interface" \
		/usr/bin/hev-socks5-tunnel "$config"

	# Wait until Hev creates its TUN device.
	i=0
	while [ "$i" -lt 50 ]; do
		[ -d "/sys/class/net/$interface" ] && break
		sleep 3
		i=$((i + 1))
	done

	if [ ! -d "/sys/class/net/$interface" ]; then
		proto_kill_command "$interface"
		rm -f "$config"
		proto_notify_error "$interface" TUN_CREATE_FAILED
		return 1
	fi

	proto_init_update "$interface" 1
	proto_set_keep 1

	for a in $ipaddrs; do
		ad="${a%%/*}"
		m="${a#*/}"
		case "$a" in
			*:*)
				[ "$m" = "$a" ] && m=128
				proto_add_ipv6_address "$ad" "$m"
			;;
			*)
				[ "$m" = "$a" ] && m=32
				proto_add_ipv4_address "$ad" "$m"
				[ "$src4" ] || src4=$ad
			;;
		esac
	done
	for g in $gateways; do
		case "$g" in
			*:*) proto_add_ipv6_route "::" 0 "$g" ;;
			*) proto_add_ipv4_route "0.0.0.0" 0 "$g" "$src4" ;;
		esac
	done

	proto_send_update "$interface"
}

proto_h2s_teardown() {
	local interface="$1"

	proto_kill_command "$interface"
	rm -f "/var/run/hev-${interface}.yml"
}

[ -n "$INCLUDE_ONLY" ] || add_protocol h2s

