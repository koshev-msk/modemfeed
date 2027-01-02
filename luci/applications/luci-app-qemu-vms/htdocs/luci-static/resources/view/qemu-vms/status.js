'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require dom';
'require uci';

var callStatus = rpc.declare({
	object: 'luci.qemu-vms',
	method: 'status',
	params: ['vm_name']
});

var callListMachines = rpc.declare({
	object: 'luci.qemu-vms',
	method: 'list_machines',
	params: []
});

var callListCpus = rpc.declare({
	object: 'luci.qemu-vms',
	method: 'list_cpus',
	params: []
});

var callStart = rpc.declare({ object: 'luci.qemu-vms', method: 'start', params: ['vm_name'] });
var callStop = rpc.declare({ object: 'luci.qemu-vms', method: 'stop', params: ['vm_name'] });
var callRestart = rpc.declare({ object: 'luci.qemu-vms', method: 'restart', params: ['vm_name'] });
var callReadlog = rpc.declare({ object: 'luci.qemu-vms', method: 'readlog', params: ['vm_name', 'lines'] });
var callConsoleOpen = rpc.declare({ object: 'luci.qemu-vms', method: 'console_open', params: ['vm_name'] });
var callConsoleClose = rpc.declare({ object: 'luci.qemu-vms', method: 'console_close', params: ['vm_name'] });
var callDeleteVm = rpc.declare({ object: 'luci.qemu-vms', method: 'delete_vm', params: ['vm_name'] });

function fmtMB(kb) {
	return kb ? (kb / 1024).toFixed(1) + ' MB' : '-';
}

// LuCI's default .modal has a fairly narrow max-width from the theme CSS,
// which leaves a lot of dead space around a VNC/terminal iframe. Widen the
// dialog after it's been inserted into the DOM (ui.showModal itself takes
// no width option).
function widenModal() {
	var modal = document.querySelector('.modal');
	if (modal) {
		modal.style.width = '92vw';
		modal.style.maxWidth = '1400px';
	}
}

function buildMachineSelect(vm, machines) {
	var select = E('select', { 'class': 'cbi-input-select', 'id': 'edit-machine' });
	machines.forEach(function(m) {
		var opt = E('option', { 'value': m });
		if (m === (vm.machine || 'q35')) opt.selected = true;
		opt.textContent = m;
		select.appendChild(opt);
	});
	if (vm.machine && !machines.includes(vm.machine)) {
		var opt = E('option', { 'value': vm.machine, 'selected': true });
		opt.textContent = vm.machine + ' (custom)';
		select.appendChild(opt);
	}
	return select;
}

function buildCpuSelect(vm, cpus) {
	var baseCpus = ['host', 'max', 'qemu64', 'Haswell', 'Skylake-Client'];
	var select = E('select', { 'class': 'cbi-input-select', 'id': 'edit-cpu' });

	baseCpus.forEach(function(c) {
		var opt = E('option', { 'value': c });
		if (c === (vm.cpu || 'host')) opt.selected = true;
		opt.textContent = c;
		select.appendChild(opt);
	});

	cpus.forEach(function(c) {
		if (baseCpus.indexOf(c) === -1) {
			var opt = E('option', { 'value': c });
			if (c === vm.cpu) opt.selected = true;
			opt.textContent = c;
			select.appendChild(opt);
		}
	});

	if (vm.cpu && !baseCpus.includes(vm.cpu) && !cpus.includes(vm.cpu)) {
		var opt = E('option', { 'value': vm.cpu, 'selected': true });
		opt.textContent = vm.cpu + ' (custom)';
		select.appendChild(opt);
	}
	return select;
}

function buildMachineSelectFallback(vm) {
	var select = E('select', { 'class': 'cbi-input-select', 'id': 'edit-machine' }, [
		E('option', { 'value': 'q35', 'selected': (vm.machine || 'q35') === 'q35' || null }, 'q35 (recommended)'),
		E('option', { 'value': 'pc', 'selected': vm.machine === 'pc' || null }, 'pc (legacy)')
	]);
	if (vm.machine && vm.machine !== 'q35' && vm.machine !== 'pc') {
		var opt = E('option', { 'value': vm.machine, 'selected': true });
		opt.textContent = vm.machine + ' (custom)';
		select.appendChild(opt);
	}
	return select;
}

function buildCpuSelectFallback(vm) {
	var baseCpus = ['host', 'max', 'qemu64', 'Haswell', 'Skylake-Client'];
	var select = E('select', { 'class': 'cbi-input-select', 'id': 'edit-cpu' });
	baseCpus.forEach(function(c) {
		var opt = E('option', { 'value': c });
		if (c === (vm.cpu || 'host')) opt.selected = true;
		opt.textContent = c;
		select.appendChild(opt);
	});
	if (vm.cpu && !baseCpus.includes(vm.cpu)) {
		var opt = E('option', { 'value': vm.cpu, 'selected': true });
		opt.textContent = vm.cpu + ' (custom)';
		select.appendChild(opt);
	}
	return select;
}

return view.extend({
	load: function() {
		return Promise.all([
			callStatus(),
			uci.load('qemu-vms')
		]);
	},

	renderCard: function(name, vm) {
		var self = this;

		return E('div', {
			'class': 'cbi-section',
			'id': 'vm-card-%s'.format(name),
			'data-vm': name
		}, [
			E('h3', {}, [
				name + ' ',
				E('span', {
					'id': 'vm-label-%s'.format(name),
					'class': 'label ' + (vm.running ? 'success' : 'warning')
				}, vm.running ? _('running') : _('stopped')),
				vm.anonymous ? ' \u26A0\uFE0F' : ''
			]),
			vm.anonymous ? E('p', { 'class': 'alert-message warning' },
				_('This VM section has no explicit name in UCI. Paths are derived from an auto-generated id and may change.')) : '',
			E('table', { 'class': 'table' }, [
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td left', 'width': '30%' }, _('PID')),
					E('td', { 'class': 'td left', 'id': 'vm-pid-%s'.format(name) }, vm.pid || '-')
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td left' }, _('RAM (host RSS)')),
					E('td', { 'class': 'td left', 'id': 'vm-ram-%s'.format(name) }, fmtMB(vm.ram_kb))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td left' }, _('Disk image size')),
					E('td', { 'class': 'td left', 'id': 'vm-disk-%s'.format(name) },
						vm.disk_bytes ? (vm.disk_bytes / 1048576).toFixed(0) + ' MB' : '-')
				])
			]),
			E('div', {
					'class': 'cbi-page-actions',
					'style': 'display: flex; flex-wrap: wrap; gap: 0.4em; row-gap: 0.5em;'
			}, [
				E('button', {
					'id': 'vm-btn-start-%s'.format(name),
					'class': 'btn cbi-button cbi-button-positive',
					'disabled': vm.running || null,
					'click': ui.createHandlerFn(self, 'handleStart', name)
				}, _('Start')),
				E('button', {
					'id': 'vm-btn-stop-%s'.format(name),
					'class': 'btn cbi-button cbi-button-negative',
					'disabled': vm.running ? null : true,
					'click': ui.createHandlerFn(self, 'handleStop', name)
				}, _('Stop')),
				E('button', {
					'id': 'vm-btn-restart-%s'.format(name),
					'class': 'btn cbi-button',
					'disabled': vm.running ? null : true,
					'click': ui.createHandlerFn(self, 'handleRestart', name)
				}, _('Restart')),
				E('button', {
					'id': 'vm-btn-console-%s'.format(name),
					'class': 'btn cbi-button',
					'disabled': vm.running ? null : true,
					'click': ui.createHandlerFn(self, 'handleConsole', name)
				}, _('Console')),
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(self, 'handleLog', name)
				}, _('Log')),
				E('button', {
					'class': 'btn cbi-button',
					'click': ui.createHandlerFn(self, 'handleEdit', name)
				}, _('Edit')),
				E('button', {
					'class': 'btn cbi-button-remove',
					'click': ui.createHandlerFn(self, 'handleDelete', name)
				}, _('Delete'))
			])
		]);
	},

	render: function(data) {
		var vms = data[0];
		var self = this;
		var container = E('div', {});

		container.appendChild(E('div', { 'class': 'cbi-section' }, [
			E('h2', {}, _('Virtual Machines')),
				E('p', { 'class': 'cbi-section-descr' },
					_('This page lists all configured virtual machines. You can start, stop, restart, open a console, view logs, edit, or delete each VM. ' +
					'Changes to VM configuration require a restart of the VM to take effect.'))
		]));

		container.appendChild(E('div', { 'class': 'cbi-page-actions', 'style': 'margin-bottom: 1em' }, [
			E('button', {
				'class': 'btn cbi-button cbi-button-add',
				'click': ui.createHandlerFn(self, 'handleEdit', null)
			}, _('Add VM'))
		]));

		Object.keys(vms).sort().forEach(function(name) {
			container.appendChild(this.renderCard(name, vms[name]));
		}.bind(this));

		poll.add(function() {
			return callStatus().then(function(vms) {
				Object.keys(vms).forEach(function(name) {
					var vm = vms[name];

					var labelEl = document.getElementById('vm-label-%s'.format(name));
					if (labelEl) {
						labelEl.textContent = vm.running ? _('running') : _('stopped');
						labelEl.className = 'label ' + (vm.running ? 'success' : 'warning');
					}

					var pidEl = document.getElementById('vm-pid-%s'.format(name));
					if (pidEl) pidEl.textContent = vm.pid || '-';

					var ramEl = document.getElementById('vm-ram-%s'.format(name));
					if (ramEl) ramEl.textContent = fmtMB(vm.ram_kb);

					var diskEl = document.getElementById('vm-disk-%s'.format(name));
					if (diskEl) diskEl.textContent = vm.disk_bytes ? (vm.disk_bytes / 1048576).toFixed(0) + ' MB' : '-';

					var startBtn = document.getElementById('vm-btn-start-%s'.format(name));
					var stopBtn = document.getElementById('vm-btn-stop-%s'.format(name));
					var restartBtn = document.getElementById('vm-btn-restart-%s'.format(name));
					var consoleBtn = document.getElementById('vm-btn-console-%s'.format(name));

					if (startBtn) startBtn.disabled = !!vm.running;
					if (stopBtn) stopBtn.disabled = !vm.running;
					if (restartBtn) restartBtn.disabled = !vm.running;
					if (consoleBtn) consoleBtn.disabled = !vm.running;
				});
			});
		}, 3);

		return container;
	},

	handleStart: function(name, ev) {
		return callStart(name).then(function(res) {
			if (!res || !res.success) {
				ui.addNotification(null, E('p',
					_('Failed to start %s: %s').format(name, (res && res.error) || _('unknown error'))), 'error');
				return;
			}
			ui.addNotification(null, E('p', _('Starting %s\u2026').format(name)), 'info');
		}).catch(function(err) {
			ui.addNotification(null, E('p',
				_('Failed to start %s: %s').format(name, err.message || err)), 'error');
		});
	},

	handleStop: function(name, ev) {
		return callStop(name).then(function(res) {
			if (!res || !res.success) {
				ui.addNotification(null, E('p',
					_('Failed to stop %s: %s').format(name, (res && res.error) || _('unknown error'))), 'error');
				return;
			}
			ui.addNotification(null, E('p', _('Stopping %s\u2026').format(name)), 'info');
		}).catch(function(err) {
			ui.addNotification(null, E('p',
				_('Failed to stop %s: %s').format(name, err.message || err)), 'error');
		});
	},

	handleRestart: function(name, ev) {
		return callRestart(name).then(function(res) {
			if (!res || !res.success) {
				ui.addNotification(null, E('p',
					_('Failed to restart %s: %s').format(name, (res && res.error) || _('unknown error'))), 'error');
				return;
			}
			ui.addNotification(null, E('p', _('Restarting %s\u2026').format(name)), 'info');
		}).catch(function(err) {
			ui.addNotification(null, E('p',
				_('Failed to restart %s: %s').format(name, err.message || err)), 'error');
		});
	},

	handleLog: function(name, ev) {
		return callReadlog(name, 400).then(function(res) {
			ui.showModal(_('Instanse log: %s').format(name), [
				E('pre', {
					'style': 'max-height: 60vh; overflow: auto; white-space: pre-wrap; font-size: 12px;'
				}, res.log || _('(empty)')),
				E('div', { 'class': 'right' }, [
					E('button', {
						'class': 'btn',
						'click': ui.hideModal
					}, _('Close'))
				])
			]);
		});
	},

	handleConsole: function(name, ev) {
		var vm = uci.get('qemu-vms', name) || {};

		if (vm.display_type === 'vnc')
			return this.showVncModal(name, vm);

		return this.showSerialModal(name);
	},

	showVncModal: function(name, vm) {
		var port = parseInt(vm.vnc_port, 10);
		if (!port) {
			ui.addNotification(null, E('p', _('This VM has no VNC port configured. Edit the VM first.')), 'error');
			return;
		}

		var wsPort = port + 1000;
		var src = '/luci-static/resources/novnc/vnc.html?host=' + window.location.hostname +
			'&port=' + wsPort + '&path=&scale=true';

		ui.showModal(_('VNC console: %s').format(name), [
			E('iframe', {
				'src': src,
				'style': 'width: 100%; height: 80vh; border: 0; background: #000;'
			}),
			E('p', { 'class': 'cbi-value-description' },
				_('The VNC websocket (port %s) must be reachable from your browser \u2014 same requirement as any other port opened directly on the router.').format(wsPort)),
			E('div', { 'class': 'right', 'style': 'margin-top: 1em' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Close'))
			])
		]);
		widenModal();
	},

	showSerialModal: function(name) {
		return callConsoleOpen(name).then(function(res) {
			if (!res.success) {
				ui.addNotification(null, E('p', res.error || _('Failed to open console')), 'error');
				return;
			}

			var src = window.location.protocol + '//' + window.location.hostname + ':' + res.port + '/';

			ui.showModal(_('Console: %s').format(name), [
				E('iframe', {
					'src': src,
					'style': 'width: 100%; height: 80vh; border: 0; background: #000;'
				}),
				E('p', { 'class': 'cbi-value-description' },
					_('ttyd console (port %s, ephemeral) must be reachable from your browser \u2014 same requirement as any other port opened directly on the router.').format(res.port)),
				E('div', { 'class': 'right', 'style': 'margin-top: 1em' }, [
					E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Close'))
				])
			]);
			widenModal();
		});
	},

	handleDelete: function(name, ev) {
		ui.showModal(_('Delete %s?').format(name), [
			E('p', {}, _('This permanently removes the VM configuration from UCI. The disk image and CD-ROM files are not touched.')),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
				' ',
				E('button', {
					'class': 'btn cbi-button-negative',
					'click': function() {
						return callDeleteVm(name).then(function(res) {
							if (!res || !res.success) {
								ui.addNotification(null, E('p',
									_('Failed to delete %s: %s').format(name, (res && res.error) || _('unknown error'))), 'error');
								return;
							}
							ui.hideModal();
							ui.addNotification(null, E('p', _('Deleted %s').format(name)), 'info');
							window.location.reload();
						}).catch(function(err) {
							ui.addNotification(null, E('p',
								_('Failed to delete %s: %s').format(name, err.message || err)), 'error');
						});
					}
				}, _('Delete'))
			])
		]);
	},

	handleEdit: function(name, ev) {
		var self = this;
		var isNew = !name;
		var existingNameForReset = isNew ? null : name;
		var vm = isNew ? {} : (uci.get('qemu-vms', name) || {});

		function showEditModal(machineSelect, cpuSelect) {
			var allNetworks = uci.sections('qemu-vms', 'network').map(function(s) { return s['.name']; });
			var allPci = uci.sections('qemu-vms', 'pci-passthrough').map(function(s) { return s['.name']; });
			var allUsb = uci.sections('qemu-vms', 'usb-passthrough').map(function(s) { return s['.name']; });
			var attachedNetworks = [].concat(vm.network || []);
			var attachedUsb = [].concat(vm.usb_passthrough || []);

			var nameInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-name', 'value': name || '', 'disabled': isNew ? null : true, 'placeholder': isNew ? _('e.g. ap, test, vlan') : null });
			var enabledInput = E('input', { 'type': 'checkbox', 'id': 'edit-enabled', 'checked': (vm.enabled !== '0') || null });
			var memoryInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-memory', 'type': 'number', 'min': '32', 'step': '32', 'value': vm.memory || '128' });
			var smpInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-smp', 'type': 'number', 'min': '1', 'max': '16', 'step': '1', 'value': vm.smp || '1' });

			var imageInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-image', 'value': vm.image || '', 'placeholder': '/mnt/disk/vm/name.img' });
			var diskBusSelect = E('select', { 'class': 'cbi-input-select', 'id': 'edit-disk-bus' }, [
				E('option', { 'value': 'virtio', 'selected': (vm.disk_bus || 'virtio') === 'virtio' || null }, 'virtio (default)'),
				E('option', { 'value': 'ide', 'selected': vm.disk_bus === 'ide' || null }, 'IDE'),
				E('option', { 'value': 'sata', 'selected': vm.disk_bus === 'sata' || null }, 'SATA/AHCI'),
				E('option', { 'value': 'scsi', 'selected': vm.disk_bus === 'scsi' || null }, 'virtio-SCSI')
			]);
			var cdromInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-cdrom', 'value': vm.cdrom || '', 'placeholder': _('optional, e.g. /mnt/disk/iso/installer.iso') });
			var customArgsInput = E('textarea', { 'class': 'cbi-input-textarea', 'id': 'edit-custom-args', 'style': 'width: 100%; height: 6em; font-family: monospace;', 'placeholder': _('one raw QEMU argument per line') }, ([].concat(vm.custom_arg || [])).join('\n'));

			var displaySelect = E('select', { 'class': 'cbi-input-select', 'id': 'edit-display' }, [
				E('option', { 'value': 'serial', 'selected': (vm.display_type || 'serial') === 'serial' || null }, _('Serial console (ttyd)')),
				E('option', { 'value': 'vnc', 'selected': vm.display_type === 'vnc' || null }, _('VNC (noVNC)'))
			]);

			var usedPorts = uci.sections('qemu-vms', 'vm').map(function(s) { return parseInt(s.vnc_port, 10); }).filter(function(p) { return !isNaN(p); });
			var suggestedPort = usedPorts.length ? Math.max.apply(null, usedPorts) + 1 : 5901;
			var vncPortInput = E('input', { 'class': 'cbi-input-text', 'id': 'edit-vnc-port', 'type': 'number', 'min': '5900', 'value': vm.vnc_port || suggestedPort });
			var vncPortRow = E('div', { 'class': 'cbi-value', 'id': 'edit-vnc-port-row' }, [
				E('label', { 'class': 'cbi-value-title' }, _('VNC port (RFB, 5900+)')),
				E('div', { 'class': 'cbi-value-field' }, [
					vncPortInput,
					E('p', { 'class': 'cbi-value-description' }, _('Serves noVNC over websocket on port %s.').format('+1000'))
				])
			]);
			displaySelect.addEventListener('change', function() {
				vncPortRow.style.display = (displaySelect.value === 'vnc') ? '' : 'none';
			});
			vncPortRow.style.display = ((vm.display_type || 'serial') === 'vnc') ? '' : 'none';

			var attachedPci = [].concat(vm.pci_passthrough || []);
			var pciSelect = E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 0.3em 1.2em;' }, allPci.map(function(p) {
				return E('label', { 'style': 'white-space: nowrap; font-weight: normal;' }, [
					E('input', {
						'type': 'checkbox',
						'class': 'edit-pci-check',
						'value': p,
						'checked': attachedPci.indexOf(p) !== -1 || null
					}),' ' + p
				]);
			}));
			if (!allPci.length) pciSelect = E('em', {}, _('No PCI passthrough sections defined yet'));

			var networkChecks = allNetworks.map(function(net) {
				return E('div', {}, [
					E('label', {}, [
						E('input', { 'type': 'checkbox', 'class': 'edit-network-check', 'value': net, 'checked': attachedNetworks.indexOf(net) !== -1 || null }),
						' ' + net
					])
				]);
			});
			if (!allNetworks.length) networkChecks = [E('em', {}, _('No networks defined yet'))];

			var usbSelect = E('div', { 'style': 'display: flex; flex-wrap: wrap; gap: 0.3em 1.2em;' }, allUsb.map(function(usb) {
				return E('label', { 'style': 'white-space: nowrap; font-weight: normal;' }, [
					E('input', { 'type': 'checkbox', 'class': 'edit-usb-check', 'value': usb, 'checked': attachedUsb.indexOf(usb) !== -1 || null }),
					' ' + usb
				]);
			}));
			if (!allUsb.length) usbSelect = E('em', {}, _('No USB passthrough sections defined yet'));

			ui.showModal(isNew ? _('Add VM') : _('Edit %s').format(name), [
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Name')),
					E('div', { 'class': 'cbi-value-field' }, nameInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Enabled')),
					E('div', { 'class': 'cbi-value-field' }, enabledInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Memory (MB)')),
					E('div', { 'class': 'cbi-value-field' }, memoryInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('SMP (vCPUs)')),
					E('div', { 'class': 'cbi-value-field' }, smpInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('CPU model')),
					E('div', { 'class': 'cbi-value-field' }, cpuSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Machine type')),
					E('div', { 'class': 'cbi-value-field' }, machineSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Disk image path')),
					E('div', { 'class': 'cbi-value-field' }, imageInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Disk bus')),
					E('div', { 'class': 'cbi-value-field' }, diskBusSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('CD-ROM (ISO)')),
					E('div', { 'class': 'cbi-value-field' }, cdromInput)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Custom QEMU arguments')),
					E('div', { 'class': 'cbi-value-field' }, [
						customArgsInput,
						E('p', { 'class': 'cbi-value-description' }, _('Escape hatch for flags with no dedicated field'))
					])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Console type')),
					E('div', { 'class': 'cbi-value-field' }, displaySelect)
				]),
				vncPortRow,
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('PCI passthrough')),
					E('div', { 'class': 'cbi-value-field' }, pciSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('USB passthrough')),
					E('div', { 'class': 'cbi-value-field' }, usbSelect)
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Attached networks')),
					E('div', { 'class': 'cbi-value-field' }, networkChecks)
				]),
				E('p', { 'class': 'cbi-section-descr', 'style': 'margin-top: 1em;' }, _('Changes will take effect after restarting the VM.')),
				E('div', { 'class': 'right', 'style': 'margin-top: 1em' }, [
					E('button', { 'class': 'btn', 'click': ui.hideModal }, _('Cancel')),
					' ',
					E('button', { 'class': 'btn', 'click': ui.createHandlerFn(self, 'handleEdit', existingNameForReset) }, _('Reset')),
					' ',
					E('button', { 'class': 'btn cbi-button-positive', 'click': ui.createHandlerFn(self, 'saveEdit', isNew ? null : name) }, _('Save'))
				])
			]);
		}

		Promise.all([callListMachines(), callListCpus()])
			.then(function(results) {
				var machines = results[0].machines || [];
				var cpus = results[1].cpus || [];

				var machineSelect = buildMachineSelect(vm, machines);
				var cpuSelect = buildCpuSelect(vm, cpus);

				showEditModal(machineSelect, cpuSelect);
			})
			.catch(function(err) {
				console.warn('Failed to load machine/CPU lists, using fallback:', err.message);
				var machineSelect = buildMachineSelectFallback(vm);
				var cpuSelect = buildCpuSelectFallback(vm);
				showEditModal(machineSelect, cpuSelect);
			});
		},
		saveEdit: function(existingName, ev) {
			var name = existingName || document.getElementById('edit-name').value.trim();

			if (!name) {
				ui.addNotification(null, E('p', _('VM name is required')), 'error');
				return;
			}
			if (!existingName && uci.get('qemu-vms', name)) {
				ui.addNotification(null, E('p', _('A VM with this name already exists')), 'error');
				return;
			}

			if (!existingName)
				uci.add('qemu-vms', 'vm', name);

			var memoryRaw = document.getElementById('edit-memory').value.trim();
			var smpRaw = document.getElementById('edit-smp').value.trim();

			if (!/^\d+$/.test(memoryRaw)) {
				ui.addNotification(null, E('p', _('Memory must be a whole number (MB)')), 'error');
				return;
			}
			if (!/^\d+$/.test(smpRaw)) {
				ui.addNotification(null, E('p', _('SMP must be a whole number')), 'error');
				return;
			}

			var memory = parseInt(memoryRaw, 10);
			var smp = parseInt(smpRaw, 10);

			if (memory < 32) {
				ui.addNotification(null, E('p', _('Memory must be \u2265 32 MB')), 'error');
				return;
			}
			if (smp < 1 || smp > 16) {
				ui.addNotification(null, E('p', _('SMP must be between 1 and 16')), 'error');
				return;
			}

			uci.set('qemu-vms', name, 'enabled', document.getElementById('edit-enabled').checked ? '1' : '0');
			uci.set('qemu-vms', name, 'memory', String(memory));
			uci.set('qemu-vms', name, 'smp', String(smp));
			uci.set('qemu-vms', name, 'cpu', document.getElementById('edit-cpu').value);
			uci.set('qemu-vms', name, 'machine', document.getElementById('edit-machine').value || 'q35');
			uci.set('qemu-vms', name, 'image', document.getElementById('edit-image').value);
			uci.set('qemu-vms', name, 'disk_bus', document.getElementById('edit-disk-bus').value);

			var displayType = document.getElementById('edit-display').value;
			uci.set('qemu-vms', name, 'display_type', displayType);

			if (displayType === 'vnc') {
				var vncPortRaw = document.getElementById('edit-vnc-port').value.trim();
				if (!/^\d+$/.test(vncPortRaw) || parseInt(vncPortRaw, 10) < 5900) {
					ui.addNotification(null, E('p', _('VNC port must be a number \u2265 5900')), 'error');
					return;
				}
				uci.set('qemu-vms', name, 'vnc_port', vncPortRaw);
			} else {
				uci.unset('qemu-vms', name, 'vnc_port');
			}

			var cdrom = document.getElementById('edit-cdrom').value.trim();
			if (cdrom)
				uci.set('qemu-vms', name, 'cdrom', cdrom);
			else
				uci.unset('qemu-vms', name, 'cdrom');

			var customArgs = document.getElementById('edit-custom-args').value
				.split('\n')
				.map(function(line) { return line.trim(); })
				.filter(function(line) { return line.length > 0; });
			if (customArgs.length)
				uci.set('qemu-vms', name, 'custom_arg', customArgs);
			else
				uci.unset('qemu-vms', name, 'custom_arg');

			var newPci = Array.prototype.slice.call(document.querySelectorAll('.edit-pci-check:checked'))
				.map(function(el) { return el.value; });
			if (newPci.length)
				uci.set('qemu-vms', name, 'pci_passthrough', newPci);
			else
				uci.unset('qemu-vms', name, 'pci_passthrough');

			var newUsb = Array.prototype.slice.call(document.querySelectorAll('.edit-usb-check:checked'))
				.map(function(el) { return el.value; });
			if (newUsb.length)
				uci.set('qemu-vms', name, 'usb_passthrough', newUsb);
			else
				uci.unset('qemu-vms', name, 'usb_passthrough');

			var newNets = Array.prototype.slice.call(document.querySelectorAll('.edit-network-check:checked'))
				.map(function(el) { return el.value; });
			if (newNets.length) {
				uci.set('qemu-vms', name, 'network', newNets);
			} else {
				uci.unset('qemu-vms', name, 'network');
			}

			return uci.save().then(function() {
				ui.hideModal();
				ui.addNotification(null, E('p',
					_('Saved to configuration. Restart the VM for changes to take effect.')), 'info');
				window.location.reload();
			});
		}
	}
);
