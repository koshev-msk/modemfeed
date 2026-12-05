'use strict';
'require baseclass';
'require ui';
'require poll';

return baseclass.extend({
	__init__() {
		this.index = [];

		ui.menu.load().then((tree) => this.render(tree));

		this.renderLive();
		this.renderSearch();
		this.fitHeader();

		L.require('dashboard-wifi');

		if (L.env.dispatchpath.join('/') == 'admin/status/overview')
			L.require('dashboard-status');
	},

	render(tree) {
		let node = tree;
		let url = '';

		this.renderModeMenu(tree);
		this.buildIndex(tree, '', []);

		if (L.env.dispatchpath.length >= 3) {
			for (var i = 0; i < 3 && node; i++) {
				node = node.children[L.env.dispatchpath[i]];
				url = url + (url ? '/' : '') + L.env.dispatchpath[i];
			}

			if (node)
				this.renderTabMenu(node, url);
		}
	},

	renderTabMenu(tree, url, level) {
		const container = document.querySelector('#tabmenu');
		const ul = E('ul', { 'class': 'tabs' });
		const children = ui.menu.getChildren(tree);
		let activeNode = null;

		children.forEach(child => {
			const isActive = (L.env.dispatchpath[3 + (level || 0)] == child.name);
			const activeClass = isActive ? ' active' : '';
			const className = 'tabmenu-item-%s %s'.format(child.name, activeClass);

			ul.appendChild(E('li', { 'class': className }, [
				E('a', { 'href': L.url(url, child.name) }, [ _(child.title) ] )]));

			if (isActive)
				activeNode = child;
		});

		if (ul.children.length == 0)
			return E([]);

		container.appendChild(ul);
		container.style.display = '';

		if (activeNode)
			this.renderTabMenu(activeNode, url + '/' + activeNode.name, (level || 0) + 1);

		return ul;
	},

	renderMainMenu(tree, url, level) {
		const ul = level ? E('ul', { 'class': 'dropdown-menu' }) : document.querySelector('#topmenu');
		const children = ui.menu.getChildren(tree);
		const cur = L.env.dispatchpath.join('/');

		if (children.length == 0 || level > 1)
			return E([]);

		children.forEach(child => {
			if (!level && child.name == 'logout')
				return;

			const full = url + '/' + child.name;
			const submenu = this.renderMainMenu(child, full, (level || 0) + 1);
			const hasSub = !!submenu.firstElementChild;
			const isActive = (cur == full || cur.indexOf(full + '/') == 0);
			const cls = [ (!level && hasSub) ? 'dropdown' : '', isActive ? 'active' : '' ].join(' ').trim();

			const a = E('a', {
				'class': (!level && hasSub) ? 'menu' : '',
				'href': hasSub ? '#' : L.url(url, child.name)
			}, [ _(child.title) ]);

			if (!level && hasSub)
				a.addEventListener('click', ev => {
					const li = ev.currentTarget.parentNode;
					const open = li.classList.contains('open');

					document.querySelectorAll('#topmenu > li.open').forEach(e => e.classList.remove('open'));

					if (!open) {
						this.placeFlyout(li);
						li.classList.add('open');
					}

					ev.preventDefault();
				});

			const li = E('li', { 'class': cls, 'data-menu': level ? null : child.name }, [ a, submenu ]);

			/* a flyout pinned by a click must not linger when another section is entered */
			if (!level && hasSub)
				li.addEventListener('mouseenter', () => {
					document.querySelectorAll('#topmenu > li.open').forEach(e => e !== li && e.classList.remove('open'));
					this.placeFlyout(li);
				});

			ul.appendChild(li);
		});

		ul.style.display = '';

		return ul;
	},

	/* the top bar fights for room: the page title and the model go first,
	   only then the controls wrap onto a second row */
	fitHeader() {
		const bar = document.querySelector('header');
		const title = bar?.querySelector('.page-title');
		const group = bar?.querySelector('.pull-right');
		let queued = false;

		if (!title || !group)
			return;

		const fit = () => {
			queued = false;
			bar.classList.remove('ds-compact');

			const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
			const ggap = parseFloat(getComputedStyle(group).columnGap) || 0;
			const room = bar.clientWidth - parseFloat(getComputedStyle(bar).paddingLeft) - parseFloat(getComputedStyle(bar).paddingRight);
			const shown = Array.from(group.children).filter(e => e.offsetParent);
			const controls = shown.reduce((w, e) => w + e.getBoundingClientRect().width, 0) + ggap * Math.max(0, shown.length - 1);

			if (title.getBoundingClientRect().width + gap + controls > room)
				bar.classList.add('ds-compact');
		};
		const queue = () => {
			if (!queued) {
				queued = true;
				requestAnimationFrame(fit);
			}
		};

		new ResizeObserver(queue).observe(bar);
		new MutationObserver(queue).observe(group, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: [ 'hidden', 'class', 'style' ] });
		document.fonts?.ready.then(queue);

		queue();
	},

	/* narrow screens: put the flyout right above its item, clamped to the bar */
	placeFlyout(li) {
		const dm = li.querySelector('.dropdown-menu');
		const nav = li.parentNode;

		if (!dm)
			return;

		if (!window.matchMedia('(max-width: 854px)').matches) {
			dm.style.left = '';
			return;
		}

		const w = Math.min(260, nav.clientWidth);
		const x = li.offsetLeft + li.offsetWidth / 2 - w / 2;

		dm.style.left = Math.max(0, Math.min(x, nav.clientWidth - w)) + 'px';
	},

	renderModeMenu(tree) {
		const ul = document.querySelector('#modemenu');
		const children = ui.menu.getChildren(tree);

		children.forEach((child, index) => {
			const isActive = L.env.requestpath.length
				? child.name === L.env.requestpath[0]
				: index === 0;

			ul.appendChild(E('li', { 'class': isActive ? 'active' : '' }, [
				E('a', { 'href': L.url(child.name) }, [ _(child.title) ])
			]));

			if (isActive)
				this.renderMainMenu(child, child.name);
		});

		if (ul.children.length > 1)
			ul.style.display = '';

		document.addEventListener('click', ev => {
			if (!ev.target.closest('#topmenu'))
				document.querySelectorAll('#topmenu > li.open').forEach(e => e.classList.remove('open'));
		});

		/* with a mouse a pinned flyout goes away when the pointer leaves the sidebar */
		document.querySelector('#sidebar')?.addEventListener('mouseleave', () => {
			if (window.matchMedia('(hover: hover)').matches)
				document.querySelectorAll('#topmenu > li.open').forEach(e => e.classList.remove('open'));
		});
	},

	renderLive() {
		const el = document.querySelector('#ds-live');

		if (!el)
			return;

		const label = el.querySelector('span');
		const show = (on) => {
			el.hidden = false;
			el.classList.toggle('off', !on);
			label.textContent = on ? 'Live' : _('Paused');
		};

		el.addEventListener('click', () => poll.active() ? poll.stop() : poll.start());

		/* poll-stop is dispatched before the timer is cleared, so poll.active()
		   is still true inside the handler and the event itself carries the state */
		document.addEventListener('poll-start', () => show(true));
		document.addEventListener('poll-stop', () => show(false));

		if (poll.active())
			show(true);
	},

	buildIndex(tree, url, trail) {
		ui.menu.getChildren(tree).forEach(child => {
			const path = url ? url + '/' + child.name : child.name;
			const names = trail.concat(_(child.title));

			if (ui.menu.getChildren(child).length)
				this.buildIndex(child, path, names);
			else if (trail.length > 1)
				this.index.push({ href: L.url(path), label: names.slice(1).join(' › ') });
		});
	},

	renderSearch() {
		const list = E('ul', { 'class': 'ds-search-list' });
		const input = E('input', { 'type': 'text', 'placeholder': _('Search pages'), 'autocomplete': 'off' });
		const box = E('div', { 'id': 'ds-search', 'hidden': '' }, [ E('div', { 'class': 'ds-search-box' }, [ input, list ]) ]);
		let sel = 0;

		const items = () => list.querySelectorAll('li');
		const mark = (n) => {
			const li = items();

			if (!li.length)
				return;

			sel = (n + li.length) % li.length;
			li.forEach((e, i) => e.classList.toggle('sel', i == sel));
			li[sel].scrollIntoView({ block: 'nearest' });
		};
		const fill = () => {
			const q = input.value.trim().toLowerCase();

			list.innerHTML = '';

			this.index.filter(e => !q || e.label.toLowerCase().indexOf(q) >= 0).slice(0, 50).forEach(e =>
				list.appendChild(E('li', {}, [ E('a', { 'href': e.href }, [ e.label ]) ])));

			mark(0);
		};
		const open = () => { box.hidden = false; input.value = ''; fill(); input.focus(); };
		const close = () => { box.hidden = true; };

		document.body.appendChild(box);

		box.addEventListener('mousedown', ev => { if (ev.target === box) close(); });
		input.addEventListener('input', fill);
		input.addEventListener('keydown', ev => {
			if (ev.key == 'ArrowDown') { mark(sel + 1); ev.preventDefault(); }
			else if (ev.key == 'ArrowUp') { mark(sel - 1); ev.preventDefault(); }
			else if (ev.key == 'Enter') { const a = items()[sel]?.firstChild; if (a) location.href = a.href; }
		});

		document.addEventListener('keydown', ev => {
			if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() == 'k') {
				ev.preventDefault();
				box.hidden ? open() : close();
			}
			else if (ev.key == 'Escape' && !box.hidden)
				close();
		});

		document.querySelector('#ds-search-btn')?.addEventListener('click', open);
	}
});
