(function () {
	const $ = id => document.getElementById(id);
	const STORAGE_KEY = 'journal', CONNECTION_KEY = 'journal-sheet';  // its own Sheet, apart from the trackers
	const today = () => new Date().toLocaleDateString('en-CA');
	const niceDate = (d, long) => new Date(d + 'T12:00').toLocaleDateString('en-CA', { weekday: long ? 'short' : undefined, month: 'short', day: 'numeric', year: d.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' });
	const fullDate = d => new Date(d + 'T12:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
	const uuid = () => crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
	const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
	const growToFit = box => { box.style.height = 'auto'; box.style.height = box.scrollHeight + 4 + 'px'; };
	// A star outline, with a left half that fills in for half stars
	const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="star-half" d="M12 2.8L9.2 8.6 2.9 9.5l4.6 4.4-1.1 6.3L12 17.2z"/><path class="star-outline" d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>';
	const starClass = (n, r) => n <= r ? 'full' : n - 0.5 === r ? 'half' : '';
	const ratingWords = r => `${String(r).replace('.5', '½')} of 5`;
	function starRow(r) {
		const s = el('span', { className: 'star-row' });
		s.innerHTML = [1, 2, 3, 4, 5].map(n => STAR.replace('<svg ', `<svg class="${starClass(n, r)}" `)).join('');
		s.setAttribute('role', 'img');
		s.setAttribute('aria-label', ratingWords(r));
		return s;
	}

	// ── What's kept on this device ───────────────

	let data;
	try { data = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) {}
	data = Object.assign({ entries: {}, drafts: {}, queue: [], lastSync: 0 }, data || {});
	// What's saved has a version. When its shape changes, raise DATA_VERSION and upgrade older
	// data here, one version at a time (if (data.v < 2) { …; data.v = 2; }), so nothing saved is lost.
	const DATA_VERSION = 1;
	if (!(data.v >= 1)) data.v = 1;  // saved before versions were added
	if (data.v > DATA_VERSION) console.warn('Saved by a newer version of this tool; it may not all show here.');
	let connection = { url: '', key: '' };
	try { connection = Object.assign(connection, JSON.parse(localStorage.getItem(CONNECTION_KEY))); } catch (e) {}
	const keep = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); return true; } catch (e) { say('This device is out of room, so this wasn\u2019t saved.'); return false; } };
	const keepConnection = () => { try { localStorage.setItem(CONNECTION_KEY, JSON.stringify(connection)); } catch (e) {} };
	const queue = (op, later) => syncer.queue(op, later);  // waits for the next sync (sync.js)

	// ── Syncing with the Sheet ───────────────────

	const connected = () => syncer.connected();  // to a Sheet, or a file
	function changeToRows(op) {
		if (op.type === 'save') return data.entries[op.id] && { action: 'save', table: Entries.TABLE, headers: Entries.COLUMNS.map(c => c[0]), formats: Entries.COLUMNS.map(c => c[1]), rows: [Entries.row(data.entries[op.id])] };
		if (op.type === 'delete') return { action: 'delete', table: Entries.TABLE, id: 'Entry ID', ids: [op.id] };
	}

	// Saving and syncing are the shared sync.js: the Sheet, or a file on this computer. This says
	// how changes become rows (changeToRows) and how what comes back is merged in (apply).
	const syncer = ToolSync({
		tool: 'journal', name: 'Journal',
		data: () => data, keep,
		conn: { get: () => connection },
		toOps: changeToRows,
		pull: () => [Entries.TABLE],
		apply(tables) {
			const fresh = Entries.fromTable(tables[Entries.TABLE]);
			for (const op of data.queue) {
				if (op.type === 'save' && data.entries[op.id]) fresh[op.id] = data.entries[op.id];
				if (op.type === 'delete') delete fresh[op.id];
			}
			data.entries = fresh;
		},
		everything: () => Object.keys(data.entries).map(id => ({ type: 'save', id })),
		render: () => { renderAll(); },
		shown: () => { showNudge(); },
	});
	const sync = () => syncer.run();

	const showSync = () => syncer.show();

	// ── Views ────────────────────────────────────

	const view = () => document.querySelector('[name=view]:checked').value;
	function showView() {
		for (const v of ['log', 'history', 'progress']) $('view-' + v).hidden = view() !== v;
		renderAll();
	}
	function showTab(v) {
		document.querySelector(`[name=view][value=${v}]`).checked = true;
		showView();
	}
	document.querySelectorAll('[name=view]').forEach(r => r.addEventListener('change', showView));

	// Open a day on Write, ready to change
	function edit(date) {
		$('reader').close();
		showTab('log');
		$('date').value = date;
		say('');
		loadDate(true);
		scrollTo({ top: 0, behavior: 'smooth' });
	}

	// ── Log ──────────────────────────────────────
	// One entry a day. What you type is kept as a draft on this device until you save.

	let editing = null, emoji = '', rating = 0, edited = false, emojiError = '';
	const onDate = d => Entries.newest(data.entries).find(e => e.date === d);
	// Messages pop up at the bottom for a few seconds, longer if there's more to read; a deletion offers Undo.
	let toastTimer;
	function say(text, undo) {
		if (!text) return;  // nothing to say: let any message finish on its own
		const toast = $('toast');
		clearTimeout(toastTimer);
		$('toast-text').textContent = text;
		$('toast-undo').hidden = !undo;
		$('toast-undo').onclick = () => { hide(); undo(); };
		// An open pop-up blocks taps outside it, so the toast goes inside the top one (or back under the page)
		const host = [...document.querySelectorAll('dialog[open]')].pop() || $('toast-home');
		if (toast.parentElement !== host) { toast.classList.remove('show'); host.append(toast); }
		requestAnimationFrame(() => requestAnimationFrame(() => toast.classList.add('show')));
		const hide = () => toast.classList.remove('show');
		toastTimer = setTimeout(hide, Math.min(8000, (undo ? 6000 : 3000) + text.length * 30));
	}
	let lat = '', lng = '';  // set when you tap the pin, cleared if you type a different place
	const form = () => ({ title: $('title').value, text: $('text').value, emoji, rating, location: $('location').value, lat, lng });
	const same = (a, b) => a.title.trim() === b.title.trim() && a.text.trim() === b.text.trim() && a.emoji === b.emoji && (a.rating || 0) === (b.rating || 0) && (a.location || '').trim() === (b.location || '').trim() && String(a.lat ?? '') === String(b.lat ?? '');
	const BLANK_ENTRY = { title: '', text: '', emoji: '', rating: 0, location: '', lat: '', lng: '' };

	// A day you've posted shows the post, unless you're editing it (or left unsaved edits)
	let dayChanged = false;
	function loadDate(change) {
		const date = $('date').value || today(), entry = onDate(date), saved = entry || BLANK_ENTRY, draft = data.drafts[date];
		editing = entry ? entry.id : null;
		edited = false;
		const shown = draft && !same(draft, saved) ? draft : saved;
		if (draft && shown === saved) { delete data.drafts[date]; keep(); }
		dayChanged = !!entry && (change === true || shown === draft);
		$('posted').hidden = !entry || dayChanged;
		$('entry-form').hidden = !!entry && !dayChanged;
		if (entry) renderPosted(entry);
		$('title').value = shown.title;
		$('text').value = shown.text;
		emoji = shown.emoji;
		rating = shown.rating || 0;
		$('location').value = shown.location || '';
		lat = shown.lat ?? '';
		lng = shown.lng ?? '';
		$('locate-status').textContent = '';
		renderPlaces();
		$('own-emoji').value = '';
		setEmojiError('');
		renderEmojis();
		renderStars();
		requestAnimationFrame(() => growToFit($('text')));
		countWords();
		$('editing').hidden = !dayChanged;
		if (dayChanged) $('editing-name').textContent = `Editing your entry from ${niceDate(date, true)}.`;
		$('draft-notice').hidden = shown !== draft;
		if (shown === draft) $('draft-text').textContent = `Picked up your unsaved draft from ${new Date(draft.at).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.`.replace('..', '.');
		$('save').textContent = entry ? 'Save changes' : 'Post';
		$('cancel-edit').hidden = $('delete-row').hidden = !entry;
		renderMemories();
	}

	function renderPosted(e) {
		const when = e.updated && e.updated !== e.logged ? `Posted ${niceDate(new Date(e.logged).toLocaleDateString('en-CA'))}, edited ${new Date(e.updated).toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : e.logged ? `Posted ${new Date(e.logged).toLocaleString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
		$('posted-body').replaceChildren(
			...(e.emoji || e.rating ? [el('p', { className: 'posted-top' }, ...(e.emoji ? [el('span', { className: 'big-emoji', textContent: e.emoji })] : []), ...(e.rating ? [starRow(e.rating)] : []))] : []),
			...(e.title ? [el('h2', { textContent: e.title })] : []),
			el('p', { className: 'posted-text', textContent: e.text }),
			...placeLine(e),
			...(when ? [el('p', { className: 'posted-when muted', textContent: when })] : []));
	}
	$('edit-posted').addEventListener('click', () => { say(''); loadDate(true); $('text').focus(); });
	$('cancel-edit').addEventListener('click', () => {
		clearTimeout(draftTimer);
		delete data.drafts[$('date').value || today()];
		keep();
		$('draft-status').textContent = '';
		say('');
		loadDate();
	});

	// Keep a draft a moment after you stop typing
	let draftTimer;
	function changed() {
		edited = true;
		clearTimeout(draftTimer);
		draftTimer = setTimeout(saveDraft, 400);
	}
	function saveDraft() {
		const d = $('date').value || today(), now = form(), saved = onDate(d) || BLANK_ENTRY;
		if (same(now, saved)) delete data.drafts[d];
		else data.drafts[d] = Object.assign(now, { at: Date.now() });
		if (keep()) $('draft-status').textContent = data.drafts[d] ? 'Draft kept on this device.' : '';
	}
	const countWords = () => { const n = Entries.words($('text').value); $('word-count').textContent = n ? (n === 1 ? '1 word' : `${n} words`) : ''; };

	$('title').addEventListener('input', changed);
	$('text').addEventListener('input', () => { growToFit($('text')); countWords(); changed(); });
	$('date').addEventListener('change', () => { clearTimeout(draftTimer); say(''); $('draft-status').textContent = ''; loadDate(); });
	$('discard-draft').addEventListener('click', () => {  // discards a draft, back to what was posted (or blank)
		delete data.drafts[$('date').value || today()];
		keep();
		$('draft-status').textContent = '';
		loadDate();
		say('Draft discarded.');
	});

	// Emoji: your last five, or one of your own in the dashed pill
	function renderEmojis() {
		const recent = Entries.recentEmojis(data.entries), own = emoji && !recent.includes(emoji);
		$('emojis').replaceChildren(...recent.map(x => {
			const input = el('input', { type: 'radio', name: 'emoji', value: x, checked: x === emoji });
			input.setAttribute('aria-label', x);
			return el('label', {}, input, el('span', { textContent: x }));
		}));
		$('own-emoji-radio').checked = !!own;
		if (own) $('own-emoji').value = emoji;
	}
	function setEmojiError(text) {
		emojiError = text;
		$('emoji-error').textContent = text;
		$('own-emoji').setAttribute('aria-invalid', text ? 'true' : 'false');
	}
	// Tapping the one that's picked unpicks it, since an emoji is optional
	$('emojis').addEventListener('click', e => {
		const input = e.target.closest('input[name=emoji]');
		if (!input) return;
		if (input.value === emoji) { input.checked = false; emoji = ''; }
		else { emoji = input.value; $('own-emoji').value = ''; $('own-emoji-radio').checked = false; setEmojiError(''); }
		changed();
	});
	$('own-emoji').addEventListener('input', () => {
		const check = Entries.checkEmoji($('own-emoji').value);
		document.querySelectorAll('[name=emoji]').forEach(r => { r.checked = false; });
		if (check.error) { setEmojiError(check.error); $('own-emoji-radio').checked = false; emoji = ''; return changed(); }
		setEmojiError('');
		emoji = check.emoji;
		const pill = document.querySelector(`#emojis input[value="${CSS.escape(emoji)}"]`);
		if (pill) { pill.checked = true; $('own-emoji').value = ''; $('own-emoji-radio').checked = false; }
		else $('own-emoji-radio').checked = !!emoji;
		changed();
	});

	// Location: type one, pick one you've used, or tap the pin to fill in where you are
	function renderPlaces() {
		$('places').replaceChildren(...Entries.places(data.entries).slice(0, 20).map(p => el('option', { value: p })));
	}
	let typedFrom = '';
	$('location').addEventListener('focus', () => { typedFrom = $('location').value; });
	$('location').addEventListener('input', () => {
		if ($('location').value.trim() !== typedFrom.trim()) { lat = lng = ''; }  // a different place than the pin found
		$('locate-status').textContent = '';
		changed();
	});
	$('locate').addEventListener('click', () => {
		if (!navigator.geolocation) { $('locate-status').textContent = 'This browser can\u2019t find your location. Type a place instead.'; return; }
		$('locate').disabled = true;
		$('locate-status').textContent = 'Finding where you are…';
		navigator.geolocation.getCurrentPosition(async pos => {
			const la = Math.round(pos.coords.latitude * 1e4) / 1e4, lo = Math.round(pos.coords.longitude * 1e4) / 1e4;
			let name = '';
			try { name = await placeName(la, lo); } catch (e) {}
			$('locate').disabled = false;
			$('location').value = name || `${la}, ${lo}`;
			typedFrom = $('location').value;
			lat = la; lng = lo;
			$('locate-status').textContent = name ? 'Filled in from where you are. You can change the wording.' : 'Couldn\u2019t look up the place name, so the coordinates are filled in. You can type a name over them.';
			changed();
		}, err => {
			$('locate').disabled = false;
			$('locate-status').textContent = err.code === 1 ? 'Location is off for this site. Allow it in your browser or phone settings, or type a place.' : 'Couldn\u2019t find where you are just now. Type a place instead.';
		}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
	});
	// A town or city name from OpenStreetMap; only asked when you tap the pin
	async function placeName(la, lo) {
		const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&addressdetails=1&lat=${la}&lon=${lo}`, { referrerPolicy: 'origin', headers: { 'Accept-Language': navigator.language || 'en' } });
		if (!r.ok) return '';
		const a = (await r.json()).address || {};
		const town = a.city || a.town || a.village || a.hamlet || a.municipality || a.county || '';
		const region = a.state || a.province || a.region || '';
		return [town, region && region !== town ? region : (town ? '' : a.country)].filter(Boolean).join(', ') || a.country || '';
	}
	// A place shown with an entry, and a map link when it came from the pin
	const apple = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
	function placeLine(e) {
		if (!e.location) return [];
		const p = el('p', { className: 'place muted' }, el('span', { textContent: '\u{1F4CD} ' }));
		if (e.lat !== '' && e.lat !== undefined && e.lng !== '' && e.lng !== undefined) {
			const href = apple ? `https://maps.apple.com/?ll=${e.lat},${e.lng}&q=${encodeURIComponent(e.location)}` : `https://www.google.com/maps/search/?api=1&query=${e.lat},${e.lng}`;
			p.append(el('a', { href, target: '_blank', rel: 'noopener', textContent: e.location }));
		} else p.append(e.location);
		return [p];
	}

	// Stars: tap once for a full star, again for a half, and a third time to clear
	function renderStars() {
		$('stars').querySelectorAll('button').forEach(b => {
			const n = Number(b.dataset.n);
			b.className = starClass(n, rating);
			b.setAttribute('aria-checked', n === Math.ceil(rating) ? 'true' : 'false');
		});
		$('rating-text').textContent = rating ? ratingWords(rating) : 'Not rated';
	}
	$('stars').innerHTML = [1, 2, 3, 4, 5].map(n => `<button type="button" role="radio" data-n="${n}" aria-label="${n} star${n > 1 ? 's' : ''}">${STAR}</button>`).join('');
	$('stars').addEventListener('click', e => {
		const b = e.target.closest('button');
		if (!b) return;
		const n = Number(b.dataset.n);
		rating = rating === n ? n - 0.5 : rating === n - 0.5 ? 0 : n;
		renderStars();
		changed();
	});

	$('save').addEventListener('click', () => {
		if (emojiError) { say('Fix the emoji first, or clear it.'); $('own-emoji').focus(); return; }
		if (!$('text').value.trim()) { say('Write something first.'); $('text').focus(); return; }
		const d = $('date').value || today(), before = editing && data.entries[editing], now = new Date().toISOString();
		const place = $('location').value.trim();
		const entry = { id: editing || uuid(), date: d, title: $('title').value.trim(), text: $('text').value.trim(), emoji, rating, location: place, lat: place ? lat : '', lng: place ? lng : '', logged: before ? before.logged : now, updated: now };
		clearTimeout(draftTimer);
		const same = (a, b) => ['date', 'title', 'text', 'emoji', 'rating', 'location'].every(k => String(a[k] ?? '') === String(b[k] ?? ''));
		if (before && same(before, entry)) { delete data.drafts[d]; keep(); $('draft-status').textContent = ''; loadDate(); return; }  // nothing changed
		data.entries[entry.id] = entry;
		delete data.drafts[d];
		queue({ type: 'save', id: entry.id });
		$('draft-status').textContent = '';
		say(before ? 'Changes saved.' : 'Posted.');
		loadDate();
		sync();
	});
	$('delete').addEventListener('click', () => {
		const entry = data.entries[editing];
		if (!entry) return;
		delete data.entries[entry.id];
		delete data.drafts[entry.date];
		queue({ type: 'delete', id: entry.id });
		loadDate();
		sync();
		say(`Deleted your entry from ${niceDate(entry.date, true)}.`, () => {
			data.entries[entry.id] = entry;
			queue({ type: 'save', id: entry.id });
			loadDate();
			renderAll();
			sync();
			say('It\u2019s back.');
		});
	});

	// On this day
	function renderMemories() {
		const list = Entries.memories(data.entries, $('date').value || today()).slice(0, 4);
		$('memories').hidden = !list.length;
		$('memory-list').replaceChildren(...list.map(({ e, label }) => {
			const b = el('button', { type: 'button', className: 'memory' },
				el('span', { className: 'muted', textContent: `${label} · ${niceDate(e.date, true)}` }),
				...(e.emoji || e.title ? [el('b', { textContent: [e.emoji, e.title].filter(Boolean).join(' ') })] : e.rating ? [starRow(e.rating)] : []),
				el('span', { className: 'memory-text', textContent: e.text }));
			b.addEventListener('click', () => openReader(e));
			return b;
		}));
	}

	// ── Reading one entry ────────────────────────

	let randomMode = false;
	function openReader(entry, random) {
		randomMode = !!random;
		$('reader-title').textContent = niceDate(entry.date, true);
		$('reader-body').replaceChildren(
			...(entry.emoji || entry.rating ? [el('p', { className: 'reader-top' }, ...(entry.emoji ? [el('span', { className: 'big-emoji', textContent: entry.emoji })] : []), ...(entry.rating ? [starRow(entry.rating)] : []))] : []),
			...(entry.title ? [el('h3', { className: 'reader-heading', textContent: entry.title })] : []),
			el('p', { className: 'reader-text', textContent: entry.text }),
			...placeLine(entry),
			el('p', { className: 'muted', textContent: fullDate(entry.date) }));
		$('reader-edit').onclick = () => edit(entry.date);
		$('reader-another').hidden = !randomMode;
		if (!$('reader').open) $('reader').showModal();
		$('reader').querySelector('.dialog-body').scrollTop = 0;
	}
	function openRandom() {
		const list = Entries.newest(data.entries);
		if (!list.length) return;
		const current = $('reader').open && randomMode ? $('reader-title').textContent : '';
		let pick, tries = 0;
		do { pick = list[Math.floor(Math.random() * list.length)]; } while (list.length > 1 && niceDate(pick.date, true) === current && ++tries < 10);
		openReader(pick, true);
	}
	$('random-entry').addEventListener('click', openRandom);
	$('reader-another').addEventListener('click', openRandom);

	// ── History ──────────────────────────────────

	let shownCount = 30;
	const monthName = m => new Date(m + '-15T12:00').toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
	function matches() {
		const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
		const pick = $('filter-emoji').value, least = Number($('filter-rating').value);
		return Entries.newest(data.entries).filter(e => {
			if (pick && e.emoji !== pick) return false;
			if (least && e.rating < least) return false;
			const hay = (e.title + ' ' + e.text + ' ' + (e.location || '')).toLowerCase();
			return words.every(w => hay.includes(w));
		});
	}

	function renderFilters() {
		const used = {};
		for (const e of Object.values(data.entries)) if (e.emoji) used[e.emoji] = (used[e.emoji] || 0) + 1;
		const pick = $('filter-emoji').value;
		$('filter-emoji').replaceChildren(el('option', { value: '', textContent: 'Any emoji' }),
			...Object.keys(used).sort((a, b) => used[b] - used[a]).map(x => el('option', { value: x, textContent: `${x}  ${used[x]}`, selected: x === pick })));
		const months = {};
		for (const e of Object.values(data.entries)) months[e.date.slice(0, 7)] = (months[e.date.slice(0, 7)] || 0) + 1;
		$('jump-to-month').replaceChildren(el('option', { value: '', textContent: 'Go to a month' }),
			...Object.keys(months).sort().reverse().map(m => el('option', { value: m, textContent: `${monthName(m)} (${months[m]})` })));
		$('jump-to-month').disabled = !Object.keys(months).length;
	}

	function renderHistory() {
		renderFilters();
		const list = matches(), filtering = $('search').value.trim() || $('filter-emoji').value || $('filter-rating').value;
		$('found').textContent = filtering ? (list.length === 1 ? '1 entry' : `${list.length} entries`) : '';
		$('random-entry').disabled = !Object.keys(data.entries).length;
		const shown = list.slice(0, shownCount), rows = [];
		let month = '';
		for (const entry of shown) {
			if (entry.date.slice(0, 7) !== month) {
				month = entry.date.slice(0, 7);
				rows.push(el('h2', { className: 'month-name', id: 'month-' + month, textContent: monthName(month) }));
			}
			const button = el('button', { type: 'button', className: 'icon-btn', innerHTML: '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>' });
			button.setAttribute('aria-label', `Edit ${niceDate(entry.date)}`);
			button.addEventListener('click', () => edit(entry.date));
			rows.push(el('article', { className: 'journal-entry' },
				el('div', { className: 'journal-entry-head' },
					el('div', {},
						el('span', { className: 'muted', textContent: niceDate(entry.date, true) }),
						...(entry.emoji ? [el('span', { className: 'journal-entry-emoji', textContent: entry.emoji })] : []),
						...(entry.rating ? [starRow(entry.rating)] : [])),
					button),
				...(entry.title ? [el('b', { className: 'journal-entry-title', textContent: entry.title })] : []),
				el('p', { textContent: entry.text }),
				...placeLine(entry)));
		}
		$('history').replaceChildren(...(rows.length ? rows : [el('p', { className: 'muted', textContent: Object.keys(data.entries).length ? 'Nothing matches.' : 'Nothing written yet.' })]));
		$('more-history').hidden = list.length <= shownCount;
	}
	let searchTimer;
	$('search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { shownCount = 30; renderHistory(); }, 150); });
	for (const id of ['filter-emoji', 'filter-rating']) $(id).addEventListener('change', () => { shownCount = 30; renderHistory(); });
	$('more-history').addEventListener('click', () => { shownCount += 30; renderHistory(); });
	$('jump-to-month').addEventListener('change', () => {
		const month = $('jump-to-month').value;
		if (!month) return;
		$('search').value = '';
		$('filter-emoji').value = $('filter-rating').value = '';
		const list = matches(), at = list.findIndex(e => e.date.slice(0, 7) === month);
		shownCount = Math.max(shownCount, at + 30);
		renderHistory();
		$('jump-to-month').value = '';
		const head = $('month-' + month);
		if (head) head.scrollIntoView({ behavior: 'smooth' });
	});

	// ── Progress ─────────────────────────────────

	function renderProgress() {
		const entries = Entries.newest(data.entries).reverse();
		if (!entries.length) {
			$('year-calendar').replaceChildren(el('p', { className: 'muted', textContent: 'Write your first entry to see your progress here.' }));
			for (const id of ['stats', 'chart', 'top-emojis']) $(id).replaceChildren();
			$('chart-box').hidden = $('top-emojis-box').hidden = $('top-places-box').hidden = true;
			return;
		}
		const now = today(), width = $('year-calendar').clientWidth || 600;
		$('year-calendar').innerHTML = Entries.calendar(data.entries, now, width);  // only dates and numbers go in

		const streaks = Entries.streaks(data.entries, now), year = now.slice(0, 4), days = new Set(entries.map(e => e.date));
		const thisYear = [...days].filter(d => d.startsWith(year)).length, sofar = Entries.dayNumber(now) - Entries.dayNumber(year + '-01-01') + 1;
		const rated = entries.filter(e => e.rating && Entries.dayNumber(now) - Entries.dayNumber(e.date) < 30);
		const totalWords = entries.reduce((n, e) => n + Entries.words(e.text), 0);
		const stat = (title, value, sub) => el('div', {}, el('dt', { textContent: title }), el('dd', { textContent: value }), el('span', { className: 'muted', textContent: sub }));
		const plural = (n, one, many) => `${n.toLocaleString('en-CA')} ${n === 1 ? one : many}`;
		$('stats').replaceChildren(
			stat('Streak', plural(streaks.current, 'day', 'days'), streaks.current ? 'in a row' : 'Write today to start one'),
			stat('Longest streak', plural(streaks.longest, 'day', 'days'), 'in a row'),
			stat('This year', plural(thisYear, 'day', 'days'), `of ${sofar} so far`),
			stat('Entries', plural(days.size, 'day', 'days'), `since ${niceDate(entries[0].date)}`),
			stat('Average rating', rated.length ? `${(rated.reduce((n, e) => n + e.rating, 0) / rated.length).toFixed(1)} of 5` : 'None yet', 'last 30 days'),
			stat('Words', totalWords.toLocaleString('en-CA'), `about ${Math.round(totalWords / days.size)} a day`),
		);

		const range = document.querySelector('[name=range]:checked').value, from = range === 'all' ? '' : Entries.addDays(now, -Number(range));
		const ratings = entries.filter(e => e.rating && e.date >= from);
		$('chart-box').hidden = false;
		if (ratings.length) $('chart').innerHTML = Entries.chart(ratings, $('chart').clientWidth || 600);
		else $('chart').replaceChildren(el('p', { className: 'muted', textContent: 'No ratings in this time yet.' }));

		const used = {};
		for (const e of entries) if (e.emoji) used[e.emoji] = (used[e.emoji] || 0) + 1;
		const top = Object.keys(used).sort((a, b) => used[b] - used[a]).slice(0, 10);
		const where = {};
		for (const e of entries) if (e.location) where[e.location] = (where[e.location] || 0) + 1;
		const spots = Object.keys(where).sort((a, b) => where[b] - where[a]).slice(0, 8);
		$('top-places-box').hidden = !spots.length;
		$('top-places').replaceChildren(...spots.map(x => el('li', {}, el('span', { textContent: x }), el('span', { className: 'muted', textContent: where[x] }))));
		$('top-emojis-box').hidden = !top.length;
		$('top-emojis').replaceChildren(...top.map(x => el('li', {}, el('span', { className: 'journal-entry-emoji', textContent: x }), el('span', { textContent: used[x] }))));
	}
	document.querySelectorAll('[name=range]').forEach(r => r.addEventListener('change', renderProgress));
	let resized;
	addEventListener('resize', () => { clearTimeout(resized); resized = setTimeout(() => { if (view() === 'progress') renderProgress(); }, 150); });

	// ── A bubble above Settings until a Sheet is connected ──

	// Closing it hides it until the page is opened again
	let nudgeClosed = false;
	function showNudge() {
		$('nudge').hidden = connected() || nudgeClosed;
	}
	$('nudge-close').addEventListener('click', () => {
		nudgeClosed = true;
		$('nudge').hidden = true;
	});
	$('nudge-settings').addEventListener('click', () => $('open-settings').click());

	// ── Pop-ups ──────────────────────────────────


	// Opening a pop-up focuses the pop-up itself, so Done isn't highlighted
	const showModal = HTMLDialogElement.prototype.showModal;
	HTMLDialogElement.prototype.showModal = function () {
		showModal.call(this);
		this.tabIndex = -1;
		this.focus({ preventScroll: true });
	};

	// iPhone: keep pop-ups above the keyboard, and their header (with Done) in view
	(function () {
		const viewport = window.visualViewport;
		if (viewport) {
			// With the keyboard up, Safari shifts the page; an open pop-up is placed in what's actually
			// on screen, above the keyboard, so the box you're typing in stays visible
			const fitDialogs = () => {
				document.documentElement.style.setProperty('--vh', viewport.height + 'px');
				const keyboard = viewport.height < innerHeight - 80;
				document.querySelectorAll('dialog[open]').forEach(d => {
					if (keyboard) Object.assign(d.style, { top: viewport.offsetTop + 8 + 'px', bottom: 'auto', margin: '0 auto', maxHeight: viewport.height - 16 + 'px' });
					else Object.assign(d.style, { top: '', bottom: '', margin: '', maxHeight: '' });
					const f = d.querySelector(':focus');
					if (keyboard && f && f.matches('input, textarea, select')) { d.scrollTop = 0; f.scrollIntoView({ block: 'nearest' }); }
				});
			};
			viewport.addEventListener('resize', fitDialogs);
			viewport.addEventListener('scroll', fitDialogs);
			fitDialogs();
		}
		document.querySelectorAll('dialog').forEach(d => {
			d.addEventListener('scroll', () => { if (d.scrollTop) d.scrollTop = 0; });
			d.addEventListener('focusin', e => {
				const body = d.querySelector('.dialog-body');
				if (body && body.contains(e.target)) setTimeout(() => { d.scrollTop = 0; e.target.scrollIntoView({ block: 'nearest' }); }, 300);
			});
		});
	})();

	document.querySelectorAll('dialog').forEach(d => {
		d.querySelector('[data-close]').addEventListener('click', () => d.close());
		d.addEventListener('click', e => { if (e.target === d) d.close(); });
	});
	$('open-guide').addEventListener('click', () => $('guide').showModal());
	$('open-settings').addEventListener('click', () => {
		fillConnection();
		$('settings').showModal();
	});

	// ── The Sheet connection ─────────────────────
	// Once connected, the address and key are locked until you tap Edit.

	let editingSheet = false;
	function showConnection(message) {
		const connected = syncer.sheetOn(), locked = connected && !editingSheet;  // the Sheet itself, whichever place is chosen
		for (const id of ['sheet-url', 'sheet-key']) { $(id).readOnly = locked; $(id).classList.toggle('locked', locked); }
		$('connect').disabled = locked;
		$('edit-sheet').disabled = !connected;
		$('edit-sheet').textContent = editingSheet ? 'Cancel' : 'Edit';
		$('disconnect').hidden = !(connected && editingSheet);
		$('sheet-state').className = 'sheet-state' + (connected ? ' on' : '') + (connected && syncer.problem && syncer.problem !== 'offline' ? ' trouble' : '');
		$('sheet-state-text').textContent = !connected ? 'Not connected' : syncer.problem === 'key' ? 'Key not accepted' : syncer.problem && syncer.problem !== 'offline' ? 'Connected, but not syncing' : syncer.problem === 'offline' ? 'Connected, offline for now' : 'Sync is on';
		$('connect-status').textContent = message !== undefined ? message : connected ? $('sync-status').textContent : 'Paste in the address and key from setting up sync, then tap Save. The Guide shows how.';
	}
	function fillConnection() {
		const c = connection;
		$('sheet-url').value = c.url;
		$('sheet-key').value = c.key;
		editingSheet = false;
		showConnection();
	}
	// The Guide link in Settings opens the Guide at the Sheet setup
	document.querySelectorAll('[data-open-guide]').forEach(b => b.addEventListener('click', () => {
		$('settings').close();
		$('guide').showModal();
		const at = $(b.dataset.openGuide || 'guide-setup');
		if (at) at.scrollIntoView({ block: 'start' });
	}));
	$('edit-sheet').addEventListener('click', () => {
		if (editingSheet) return fillConnection();  // Cancel puts back what was there
		editingSheet = true;
		showConnection('Change the address or key, then tap Save.');
		$('sheet-url').focus();
	});
	$('connect').addEventListener('click', async () => {
		const url = $('sheet-url').value.trim(), key = $('sheet-key').value.trim();
		if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) {
			showConnection('That address doesn\u2019t look right. It starts with https://script.google.com/macros/s/ and ends with /exec.');
			return;
		}
		if (!key) { showConnection('Paste in the key too.'); return; }
		showConnection('Checking the Sheet…');
		if (!(await syncer.checkSheet(url, key))) return showConnection('Not connected. Nothing was changed in that Sheet.');  // another tracker's Sheet, and you said no
		connection = { url, key };
		keepConnection();
		editingSheet = false;
		showConnection('Connecting…');
		await sync();
		showConnection(syncer.problem ? $('sync-status').textContent : 'Connected. Your entries are syncing.');
	});
	$('disconnect').addEventListener('click', () => {
		connection = { url: '', key: '' };
		keepConnection();
		syncer.problem = '';
		fillConnection();
		showConnection('Sync is off on this device. Your entries stay here, and in what was already synced.');
		showSync();
	});

	$('copy-script').addEventListener('click', async () => {
		const button = $('copy-script');
		try {
			const text = fetch('/assets/js/projects/2026-12b/sheet-script.gs').then(r => { if (!r.ok) throw new Error(); return r.text(); });
			if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]);
			else await navigator.clipboard.writeText(await text);
			button.textContent = 'Copied';
		} catch (e) {
			button.textContent = 'Couldn\u2019t copy';
			open('/assets/js/projects/2026-12b/sheet-script.gs', '_blank', 'noopener');
		}
		setTimeout(() => { button.textContent = 'Copy the script'; }, 2000);
	});

	$('export').addEventListener('click', () => {
		const cell = v => /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
		const lines = [Entries.COLUMNS.map(c => c[0])].concat(Entries.newest(data.entries).reverse().map(Entries.row));
		const link = el('a', { href: URL.createObjectURL(new Blob(['\ufeff' + lines.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' })), download: `journal-${today()}.csv` });
		link.click();
		setTimeout(() => URL.revokeObjectURL(link.href), 60000);
	});

	// ── Importing ────────────────────────────────
	// Pick a CSV in Settings, or drop one anywhere on the page.

	let pending = null;
	function importFile(file) {
		if (!file) return;
		if (!/\.(csv|txt|tsv)$/i.test(file.name) && !/csv|text/.test(file.type)) return showImport('That isn\u2019t a CSV file.');
		if (file.size > 20e6) return showImport('That file is too big to import.');
		const reader = new FileReader();
		reader.onload = () => {
			const got = Entries.readCSV(String(reader.result), today());
			if (got.error) return showImport(got.error);
			if (!got.entries.length) return showImport('Nothing to import. ' + skipped(got.notes));
			const overlap = got.entries.filter(e => onDate(e.date)).length;
			pending = got;
			const n = got.entries.length, them = n === 1 ? '1 entry' : `${n.toLocaleString('en-CA')} entries`;
			const span = n > 1 ? `, from ${niceDate(got.entries[0].date)} to ${niceDate(got.entries[n - 1].date)}` : '';
			showImport(`Found ${them} in ${file.name}${span}.` + (overlap ? ` ${overlap === 1 ? '1 is for a day' : `${overlap.toLocaleString('en-CA')} are for days`} you've already written.` : ''), skipped(got.notes), overlap);
		};
		reader.onerror = () => showImport('Couldn\u2019t read that file.');
		reader.readAsText(file);
	}

	function skipped(counts) {
		const bits = [];
		if (counts.noDate) bits.push(`${counts.noDate} without a date I could read`);
		if (counts.empty) bits.push(`${counts.empty} with no entry`);
		if (counts.future) bits.push(`${counts.future} dated in the future`);
		const out = [];
		if (bits.length) out.push(`Skipping ${bits.join(', ')}.`);
		if (counts.repeats) out.push(`${counts.repeats} ${counts.repeats === 1 ? 'day was' : 'days were'} in the file more than once, so the last one is used.`);
		if (counts.emoji) out.push(`${counts.emoji} ${counts.emoji === 1 ? 'emoji wasn\u2019t' : 'emojis weren\u2019t'} one emoji, so ${counts.emoji === 1 ? 'it\u2019s' : 'they\u2019re'} left off.`);
		if (counts.rating) out.push(`${counts.rating} ${counts.rating === 1 ? 'rating wasn\u2019t' : 'ratings weren\u2019t'} 0 to 5, so ${counts.rating === 1 ? 'it\u2019s' : 'they\u2019re'} left off.`);
		return out.join(' ');
	}

	// overlap: undefined for a message only, 0 to just import, more to ask what to do with days you've written
	function showImport(text, more, overlap) {
		$('import-text').textContent = text;
		$('import-more').textContent = more || '';
		$('import-go').hidden = overlap === undefined;
		$('import-go').textContent = overlap ? 'Replace' : 'Import';
		$('import-skip').hidden = !overlap;
		$('import-cancel').textContent = overlap === undefined ? 'Done' : 'Cancel';
		if (overlap === undefined) pending = null;
		if (!$('import-dialog').open) $('import-dialog').showModal();
	}

	function runImport(replace) {
		if (!pending) return;
		const now = new Date().toISOString();
		let added = 0, replaced = 0, kept = 0;
		for (const e of pending.entries) {
			const old = onDate(e.date);
			if (old && !replace) { kept++; continue; }
			const entry = Object.assign({ id: old ? old.id : uuid(), logged: old ? old.logged : now, updated: now }, e);
			data.entries[entry.id] = entry;
			queue({ type: 'save', id: entry.id }, true);
			old ? replaced++ : added++;
		}
		pending = null;
		keep();
		const bits = [`Imported ${(added + replaced).toLocaleString('en-CA')} ${added + replaced === 1 ? 'entry' : 'entries'}.`];
		if (replaced) bits.push(`${replaced.toLocaleString('en-CA')} replaced what you'd written.`);
		if (kept) bits.push(`Kept what you'd already written for ${kept.toLocaleString('en-CA')} ${kept === 1 ? 'day' : 'days'}.`);
		showImport(bits.join(' '), connected() ? 'They\u2019re syncing now.' : 'They\u2019re on this device. Turn on sync in Settings to have them on your other devices too.');
		edited = false;
		renderAll();
		sync();
	}
	$('import-go').addEventListener('click', () => runImport(true));
	$('import-skip').addEventListener('click', () => runImport(false));
	$('import-cancel').addEventListener('click', () => { pending = null; $('import-dialog').close(); });
	$('import-pick').addEventListener('click', () => $('import-file').click());
	$('import-file').addEventListener('change', () => { importFile($('import-file').files[0]); $('import-file').value = ''; });

	// Dropping a file anywhere on the page
	let drags = 0;
	const hasFile = e => [...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files');
	addEventListener('dragenter', e => {
		if (!hasFile(e)) return;
		e.preventDefault();
		drags++;
		document.querySelectorAll('dialog[open]').forEach(d => d.close());  // pop-ups would cover the drop area
		$('drop-zone').hidden = false;
	});
	addEventListener('dragover', e => { if (hasFile(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
	addEventListener('dragleave', e => { if (!hasFile(e)) return; if (--drags <= 0) { drags = 0; $('drop-zone').hidden = true; } });
	addEventListener('drop', e => {
		if (!hasFile(e)) return;
		e.preventDefault();
		drags = 0;
		$('drop-zone').hidden = true;
		$('settings').close();
		importFile(e.dataTransfer.files[0]);
	});

	// ── Starting up ──────────────────────────────

	function renderAll() {
		if (view() === 'log') { if (edited) { renderEmojis(); renderMemories(); } else loadDate(dayChanged); }  // never wipe what you're typing
		if (view() === 'history') renderHistory();
		if (view() === 'progress') renderProgress();
	}

	$('date').value = today();
	$('date').max = today();
	loadDate();
	showSync();
	sync();
	addEventListener('online', sync);
	addEventListener('pagehide', () => { if (edited) { clearTimeout(draftTimer); saveDraft(); } });
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) { if (edited) { clearTimeout(draftTimer); saveDraft(); } return; }
		if ($('date').max !== today()) $('date').max = today();
		if (Date.now() - data.lastSync > 60000) sync();
	});
})();
