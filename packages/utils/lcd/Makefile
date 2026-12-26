include $(TOPDIR)/rules.mk

PKG_NAME:=lcd160x
PKG_VERSION:=0.0.2
PKG_RELEASE:=1

PKG_MAINTAINER:=Konstantine <shevlakov@132lan.ru>
PKG_LICENSE:=GPL-2.0-or-later

include $(INCLUDE_DIR)/package.mk

define Package/lcd160x
  SECTION:=utils
  CATEGORY:=Utilities
  TITLE:=Print text via i2c to lcd160x/lcd200x displays
  DEPENDS:=+kmod-i2c-core +LCD_FTDI:libftdi1
endef

define Package/lcd160x/description
  Print text to LCD1602/1604 displays over /dev/i2c-N and PCF8574 (or over USB with an FT232H)
endef

define Package/lcd160x/config
	config LCD_FTDI
		bool "USB backend for FT232H (-u option, needs libftdi1)"
		depends on PACKAGE_lcd160x
		default n
endef

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
	$(CP) ./src/* $(PKG_BUILD_DIR)/
endef

ifdef CONFIG_LCD_FTDI
LCD_CFLAGS:=-DWITH_FTDI -I$(STAGING_DIR)/usr/include/libftdi1
LCD_LIBS:=-lftdi1
endif

define Build/Compile
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_CPPFLAGS) $(LCD_CFLAGS) \
		-o $(PKG_BUILD_DIR)/lcd $(PKG_BUILD_DIR)/lcd.c \
		$(TARGET_LDFLAGS) $(LCD_LIBS)
endef

define Package/lcd160x/install
	$(INSTALL_DIR) $(1)/usr/bin
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/lcd $(1)/usr/bin/
endef

$(eval $(call BuildPackage,lcd160x))
