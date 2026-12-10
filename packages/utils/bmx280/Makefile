include $(TOPDIR)/rules.mk

PKG_NAME:=bmx280
PKG_VERSION:=0.0.2
PKG_RELEASE:=1

PKG_MAINTAINER:=Konstantine <shevlakov@132lan.ru>
PKG_LICENSE:=GPL-2.0-or-later

include $(INCLUDE_DIR)/package.mk

define Package/bmx280
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=BMP280/BME280 sensor reader with JSON output
  DEPENDS:=+kmod-i2c-core +BMX280_FTDI:libftdi1
endef

define Package/bmx280/description
  Reads Bosch BMP280/BME280 over /dev/i2c-N (or over USB with an FT232H)
  and prints temperature (C), pressure (mmHg) and humidity (%) as JSON.
endef

define Package/bmx280/config
	config BMX280_FTDI
		bool "USB backend for FT232H (-u option, needs libftdi1)"
		depends on PACKAGE_bmx280
		default n
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
endef

ifdef CONFIG_BMX280_FTDI
BMX280_CFLAGS:=-DWITH_FTDI -I$(STAGING_DIR)/usr/include/libftdi1
BMX280_LIBS:=-lftdi1
endif

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_CPPFLAGS) $(BMX280_CFLAGS) \
		-o $(PKG_BUILD_DIR)/bmx280 $(PKG_BUILD_DIR)/bmx280.c \
		$(TARGET_LDFLAGS) $(BMX280_LIBS)
endef

define Package/bmx280/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/bmx280 $(1)/usr/bin/
endef

$(eval $(call BuildPackage,bmx280))
