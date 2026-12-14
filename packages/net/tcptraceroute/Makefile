include $(TOPDIR)/rules.mk

PKG_NAME:=tcptraceroute
PKG_VERSION:=1.5_beta7
PKG_RELEASE:=1

PKG_SOURCE_VERSION:=3772409867b3c5591c50d69f0abacf780c3a555f
PKG_SOURCE:=$(PKG_NAME)-$(PKG_SOURCE_VERSION).tar.gz
PKG_SOURCE_URL:=https://codeload.github.com/mct/tcptraceroute/tar.gz/$(PKG_SOURCE_VERSION)?
PKG_HASH:=f8b0cef394f375f02b1734e4405bfd3c24cdf44a9111be599a41663d2fcd5e66

PKG_BUILD_DIR:=$(BUILD_DIR)/$(PKG_NAME)-$(PKG_SOURCE_VERSION)

PKG_MAINTAINER:=Konstantine Shevlakov <konst.shell@gmail.com>
PKG_LICENSE:=GPL-2.0-or-later
PKG_LICENSE_FILES:=COPYING

include $(INCLUDE_DIR)/package.mk

define Package/tcptraceroute
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=Routing and Redirection
  TITLE:=Traceroute implementation using TCP packets
  URL:=https://github.com/mct/tcptraceroute
  DEPENDS:=+libpcap +libnet-1.2.x
endef

define Package/tcptraceroute/description
  A traceroute implementation using TCP packets. Sends TCP SYN probes,
  so it passes through most firewalls that drop UDP/ICMP traceroute.
  Needs root (raw sockets and packet capture).
endef

# configure not needed: AC_RUN_IFELSE fails cross build
define Build/Configure
endef

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_CPPFLAGS) \
		-DLIBNET_API_VERSION=110 \
		-DDEFAULT_PORT=80 \
		-DPACKAGE='"$(PKG_NAME)"' \
		-DVERSION='"$(PKG_VERSION)"' \
		-DTARGET='"$(GNU_TARGET_NAME)"' \
		-Wno-deprecated-declarations \
		-o $(PKG_BUILD_DIR)/tcptraceroute \
		$(addprefix $(PKG_BUILD_DIR)/,main.c datalink.c util.c probe.c capture.c) \
		$(TARGET_LDFLAGS) -lnet -lpcap
endef

define Package/tcptraceroute/install
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/tcptraceroute $(1)/usr/sbin/
endef

$(eval $(call BuildPackage,tcptraceroute))
