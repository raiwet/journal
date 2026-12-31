Tracker.start(function () {
	const { $, el, newId, today, monthName, growToFit, pencilButton, saved, savedConnection, saveRows, deleteRows, view, say, ask, askDelete, connectionSettings, downloadCsv, importDays, keepSyncing, locationBox, mapLink } = Tracker;  // the parts every tracker shares
	const STORAGE_KEY = 'journal', CONNECTION_KEY = 'journal-sheet';  // its own Sheet, apart from the trackers
	const niceDate = (date, weekday) => Tracker.niceDate(date, { weekday });
	const fullDate = d => new Date(d + 'T12:00').toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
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

	const { data, keep } = saved(STORAGE_KEY, { entries: {}, drafts: {}, queue: [], lastSync: 0 });
	const connection = savedConnection(CONNECTION_KEY);

	// ── Syncing with the Sheet ───────────────────

	function changeToRows(op) {
		if (op.type === 'save') return data.entries[op.id] && saveRows(Entries.TABLE, Entries.COLUMNS, [Entries.row(data.entries[op.id])]);
		if (op.type === 'delete') return deleteRows(Entries.TABLE, 'Entry ID', [op.id]);
	}

	// Saving and syncing are the shared sync.js: the Sheet, or a file on this computer. This says
	// how changes become rows (changeToRows) and how what comes back is merged in (apply).
	const syncer = ToolSync({
		tool: 'journal', name: 'Journal',
		data: () => data, keep,
		conn: connection,
		toOps: changeToRows,
		pull: () => [Entries.TABLE],
		apply(tables) {
			data.entries = syncer.merge(Entries.fromTable(tables[Entries.TABLE]), data.entries);
		},
		everything: () => Object.keys(data.entries).map(id => ({ type: 'save', id })),
		render: () => { renderAll(); },
		shown: () => connectionPart.showNudge(),
	});
	const { queue, run: sync, show: showSync, connected } = syncer;

	// ── Views ────────────────────────────────────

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
	$('discard-draft').addEventListener('click', () => ask('Discard this draft?', () => {  // back to what was posted (or blank)
		delete data.drafts[$('date').value || today()];
		keep();
		$('draft-status').textContent = '';
		loadDate();
		say('Draft discarded.');
	}, { text: 'What you\u2019ve typed for this day will be cleared. Anything already posted stays.', yes: 'Discard' }));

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
	locationBox({ found: (latitude, longitude) => { lat = latitude; lng = longitude; }, changed });
	function placeLine(e) {
		if (!e.location) return [];
		const p = el('p', { className: 'place muted' }, el('span', { textContent: '\u{1F4CD} ' }));
		p.append(mapLink(e) || e.location);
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
		const entry = { id: editing || newId(), date: d, title: $('title').value.trim(), text: $('text').value.trim(), emoji, rating, location: place, lat: place ? lat : '', lng: place ? lng : '', logged: before ? before.logged : now, updated: now };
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
		const day = niceDate(entry.date, true), change = type => { queue({ type, id: entry.id }); loadDate(); renderAll(); sync(); };
		askDelete('entry', {
			name: entry.title || day,
			details: entry.title ? day : '',
			done: `Deleted your entry from ${day}.`,
			remove: () => { delete data.entries[entry.id]; delete data.drafts[entry.date]; change('delete'); },
			restore: () => { data.entries[entry.id] = entry; change('save'); },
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
			const button = pencilButton(`Edit ${niceDate(entry.date)}`, () => edit(entry.date));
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

	// ── Settings ─────────────────────────────────

	$('open-settings').addEventListener('click', () => {
		connectionPart.fill();
		$('settings').showModal();
	});

	// ── The Sheet connection ─────────────────────
	// Once connected, the address and key are put away until you tap Edit.

	const connectionPart = connectionSettings({
		syncer,
		...connection,
		syncing: 'Your entries are syncing', staying: 'Your entries stay here',
	});

	$('export').addEventListener('click', () => {
		downloadCsv([Entries.COLUMNS.map(c => c[0])].concat(Entries.newest(data.entries).reverse().map(Entries.row)), `journal-${today()}.csv`);
	});

	// ── Importing ────────────────────────────────
	// Pick a CSV in Settings, or drop one anywhere on the page.

	const left = (n, one, many, what) => n && `${n} ${n === 1 ? one : many} ${what}, so ${n === 1 ? 'it\u2019s' : 'they\u2019re'} left off.`;
	importDays({
		one: 'entry', many: 'entries', done: 'written',
		async read(file) {
			if (!/\.(csv|txt|tsv)$/i.test(file.name) && !/csv|text/.test(file.type)) throw new Error('That isn\u2019t a CSV file.');
			if (file.size > 20e6) throw new Error('That file is too big to import.');
			const found = Entries.readCSV(await file.text(), today());
			if (found.error) throw new Error(found.error);
			return found;
		},
		missing: notes => [notes.empty && `${notes.empty} with no entry`],
		leftOff: notes => [left(notes.emoji, 'emoji wasn\u2019t', 'emojis weren\u2019t', 'one emoji'), left(notes.rating, 'rating wasn\u2019t', 'ratings weren\u2019t', '0 to 5')],
		onDate, connected,
		save(entry) {
			data.entries[entry.id] = { ...entry, updated: new Date().toISOString() };
			queue({ type: 'save', id: entry.id }, true);
		},
		after() { keep(); edited = false; renderAll(); sync(); },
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
	keepSyncing(syncer, () => data.lastSync);
	addEventListener('pagehide', () => { if (edited) { clearTimeout(draftTimer); saveDraft(); } });
	document.addEventListener('visibilitychange', () => {
		if (document.hidden) { if (edited) { clearTimeout(draftTimer); saveDraft(); } return; }
		if ($('date').max !== today()) $('date').max = today();
	});
});
