#
# This is free software, licensed under the Apache License, Version 2.0 .
#

include $(TOPDIR)/rules.mk

LUCI_TITLE:=Dashboard Theme (sidebar, dark and light palettes, based on Bootstrap)
LUCI_DEPENDS:=+luci-base +luci-theme-bootstrap

PKG_LICENSE:=Apache-2.0

define Package/luci-theme-dashboard/postrm
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete luci.themes.Dashboard
	uci -q delete luci.themes.DashboardDarkModern
	uci -q delete luci.themes.DashboardDarkClassic
	uci -q delete luci.themes.DashboardLightGreen
	uci -q delete luci.themes.DashboardLightBlue
	uci commit luci
}
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
