// ═════════════════════════════════════════════
// Journal entries as data: Sheet rows, emojis, streaks and memories. Nothing here touches the page.
// ═════════════════════════════════════════════
const Entries = (function () {
	const TABLE = 'Journal';
	const COLUMNS = [
		['Entry ID', '@'], ['Date', 'yyyy-mm-dd'], ['Emoji', '@'], ['Rating', 'General'], ['Title', '@'], ['Entry', '@'],
		['Location', '@'], ['Latitude', 'General'], ['Longitude', 'General'], ['Words', 'General'], ['Logged', '@'], ['Updated', '@'],
	];
	const STARTERS = ['😄', '🙂', '😐', '😔', '😤'];  // until you've used five of your own

	const dayNumber = d => new Date(d + 'T12:00').getTime() / 86400000;
	const addDays = (d, n) => new Date((dayNumber(d) + n) * 86400000).toISOString().slice(0, 10);
	const words = text => (String(text).trim().match(/\S+/g) || []).length;

	// ── One emoji, and only one ──────────────────
	// Emojis can be several characters joined together (👍🏽, 👨‍👩‍👧, 🇨🇦), so count what you see.

	const pieces = s => window.Intl && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)].map(x => x.segment) : Array.from(s);
	const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)/u;
	function checkEmoji(text) {
		const s = String(text).trim();
		if (!s) return { emoji: '' };
		const parts = pieces(s);
		if (parts.length > 1) return { error: parts.every(p => EMOJI.test(p)) ? 'Just one emoji, please.' : 'That isn\u2019t one emoji.' };
		return EMOJI.test(s) ? { emoji: s } : { error: 'That isn\u2019t an emoji.' };
	}

	// Ratings go up in half stars, from ½ to 5. Also reads ★★★½ written out.
	function toRating(v) {
		const s = String(v === null || v === undefined ? '' : v).trim();
		if (!s) return 0;
		let n = /^[★☆½\s]+$/.test(s) ? (s.match(/★/g) || []).length + (s.includes('½') ? 0.5 : 0) : Number(s.replace(',', '.'));
		if (!Number.isFinite(n)) return null;
		n = Math.round(n * 2) / 2;
		return n >= 0 && n <= 5 ? n : null;
	}

	// ── To and from the Sheet ────────────────────

	const row = e => [e.id, e.date, e.emoji, e.rating || '', e.title, e.text, e.location || '', e.lat === undefined ? '' : e.lat, e.lng === undefined ? '' : e.lng, words(e.text), e.logged, e.updated];
	const coord = (v, max) => { const n = Number(String(v).trim()); return String(v).trim() !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : ''; };

	function fromTable(table) {
		const entries = {};
		if (!table || !table.rows) return entries;
		const at = {};
		table.headers.forEach((name, i) => { at[name] = i; });
		const get = (r, name) => at[name] === undefined ? '' : String(r[at[name]] === null ? '' : r[at[name]]);
		for (const r of table.rows) {
			const id = get(r, 'Entry ID').trim(), date = get(r, 'Date').slice(0, 10);
			if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
			entries[id] = {
				id, date, emoji: checkEmoji(get(r, 'Emoji')).emoji || '', rating: toRating(get(r, 'Rating')) || 0,
				title: get(r, 'Title'), text: get(r, 'Entry'), location: get(r, 'Location'), lat: coord(get(r, 'Latitude'), 90), lng: coord(get(r, 'Longitude'), 180),
				logged: get(r, 'Logged'), updated: get(r, 'Updated'),
			};
		}
		return entries;
	}

	// ── Working things out ───────────────────────

	// Newest first; if two devices both wrote a day, the latest one wins on the Log
	const newest = entries => Object.values(entries).sort((a, b) => b.date.localeCompare(a.date) || b.updated.localeCompare(a.updated));

	function recentEmojis(entries) {
		const seen = [];
		for (const e of newest(entries)) if (e.emoji && !seen.includes(e.emoji)) { seen.push(e.emoji); if (seen.length === 5) break; }
		for (const s of STARTERS) if (seen.length < 5 && !seen.includes(s)) seen.push(s);
		return seen;
	}

	function places(entries) {
		const seen = [];
		for (const e of newest(entries)) if (e.location && !seen.includes(e.location)) seen.push(e.location);
		return seen;
	}

	// Days in a row, ending today (or yesterday, since today isn't over)
	function streaks(entries, today) {
		const days = [...new Set(Object.values(entries).map(e => e.date))].sort();
		let longest = 0, run = 0, prev = null;
		for (const d of days) { run = prev && dayNumber(d) - dayNumber(prev) === 1 ? run + 1 : 1; longest = Math.max(longest, run); prev = d; }
		const have = new Set(days);
		let current = 0, d = have.has(today) ? today : addDays(today, -1);
		while (have.has(d)) { current++; d = addDays(d, -1); }
		return { current, longest };
	}

	// What you wrote on this date in past years, and on this day of the month in the past year
	function memories(entries, date) {
		const [y, m, dd] = date.split('-').map(Number), dates = [];
		for (const e of newest(entries)) {
			if (e.date >= date) continue;
			const [ey, em, ed] = e.date.split('-').map(Number);
			const months = (y - ey) * 12 + (m - em);
			if (em === m && ed === dd) dates.push({ e, label: y - ey === 1 ? 'A year ago' : `${y - ey} years ago` });
			else if (ed === dd && months > 0 && months < 12) dates.push({ e, label: months === 1 ? 'A month ago' : `${months} months ago` });
		}
		return dates;
	}

	// ── Pictures ─────────────────────────────────

	// The last six months as squares, one a day, darker for higher ratings
	function calendar(entries, today, width) {
		const byDate = {};
		for (const e of newest(entries)) if (!byDate[e.date]) byDate[e.date] = e;
		const weeks = 26, end = today, endDow = new Date(end + 'T12:00').getDay();
		const start = addDays(end, -(weeks - 1) * 7 - endDow);
		const left = 30, gap = 3, cell = Math.max(7, Math.min(16, Math.floor((width - left) / weeks) - gap)), size = cell + gap;
		const height = 18 + 7 * size;
		let svg = '', lastMonth = '';
		for (let week = 0; week < weeks; week++) {
			for (let r = 0; r < 7; r++) {
				const d = addDays(start, week * 7 + r);
				if (d > end) continue;
				const e = byDate[d];
				const cls = e ? `on rating-${Math.ceil(e.rating || 0)}` : 'no-entry';
				svg += `<rect class="${cls}" x="${left + week * size}" y="${18 + r * size}" width="${cell}" height="${cell}" rx="${Math.min(4, cell / 3)}"><title>${d}${e ? (e.rating ? ` · ${e.rating} of 5` : ' · written') : ''}</title></rect>`;
			}
			const first = addDays(start, week * 7), month = first.slice(0, 7);
			if (month !== lastMonth && first.slice(8) <= '07') {
				svg += `<text x="${left + week * size}" y="11">${new Date(first + 'T12:00').toLocaleDateString('en-CA', { month: 'short' })}</text>`;
				lastMonth = month;
			}
		}
		const labels = [['Mon', 1], ['Wed', 3], ['Fri', 5]].map(([t, r]) => `<text x="0" y="${18 + r * size + cell - 2}">${t}</text>`).join('');
		return `<svg width="${left + weeks * size}" height="${height}" role="img" aria-label="Days written in the last six months">${labels}${svg}</svg>`;
	}

	// Each day's rating as a dot, with a line for the 7-day average
	function chart(list, width) {
		const height = 200, left = 30, right = 12, top = 12, bottom = 28;
		const t0 = dayNumber(list[0].date), t1 = dayNumber(list[list.length - 1].date);
		const x = d => t1 === t0 ? (left + width - right) / 2 : left + (dayNumber(d) - t0) / (t1 - t0) * (width - left - right);
		const y = v => top + (5.3 - v) / 4.6 * (height - top - bottom);
		const short = d => new Date(d + 'T12:00').toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
		const grid = [1, 3, 5].map(v => `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 10}" y="${y(v) + 4}" text-anchor="end">${v}★</text>`).join('');
		const dots = list.map(e => `<circle cx="${x(e.date)}" cy="${y(e.rating)}" r="${list.length > 60 ? 2 : 3.5}"><title>${short(e.date)}: ${e.rating} of 5</title></circle>`).join('');
		const avg = list.map((e, i) => {
			let sum = 0, n = 0;
			for (let j = i; j >= 0 && dayNumber(e.date) - dayNumber(list[j].date) < 7; j--) { sum += list[j].rating; n++; }
			return `${x(e.date)},${y(sum / n)}`;
		});
		const line = list.length > 1 ? `<polyline class="line" points="${avg.join(' ')}"/>` : '';
		const dates = `<text x="${left}" y="${height - 6}">${short(list[0].date)}</text>` + (list.length > 1 ? `<text x="${width - right}" y="${height - 6}" text-anchor="end">${short(list[list.length - 1].date)}</text>` : '');
		return `<svg width="${width}" height="${height}" role="img" aria-label="Ratings chart">${grid}${dots}${line}${dates}</svg>`;
	}

	// ── Importing a CSV ──────────────────────────

	// Rows of cells, allowing for quotes, commas and line breaks inside quotes
	function parseCSV(text) {
		text = text.replace(/^\ufeff/, '');
		const first = text.split(/\r?\n/, 1)[0];
		const count = ch => first.split(ch).length;
		const separator = [',', ';', '\t'].reduce((a, b) => count(b) > count(a) ? b : a);
		const rows = [];
		let cells = [], cell = '', quoted = false;
		for (let i = 0; i < text.length; i++) {
			const char = text[i];
			if (quoted) {
				if (char === '"' && text[i + 1] === '"') { cell += '"'; i++; }
				else if (char === '"') quoted = false;
				else cell += char;
			} else if (char === '"' && cell === '') quoted = true;
			else if (char === separator) { cells.push(cell); cell = ''; }
			else if (char === '\n' || char === '\r') {
				if (char === '\r' && text[i + 1] === '\n') i++;
				cells.push(cell); rows.push(cells); cells = []; cell = '';
			} else cell += char;
		}
		if (cell !== '' || cells.length) { cells.push(cell); rows.push(cells); }
		return rows.filter(r => r.some(c => c.trim() !== ''));
	}

	const NAMES = {
		date: ['date', 'day'],
		text: ['entry', 'text', 'journal', 'body', 'content', 'note', 'notes'],
		title: ['title', 'headline', 'subject'],
		emoji: ['emoji', 'mood'],
		rating: ['rating', 'stars', 'score'],
		location: ['location', 'place', 'where'],
		lat: ['latitude', 'lat'],
		lng: ['longitude', 'lng', 'lon', 'long'],
	};
	function toDate(v) {
		const m = String(v).trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/);
		if (!m) return '';
		const d = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
		return new Date(d + 'T12:00').toISOString().slice(0, 10) === d ? d : '';  // a real day, not Feb 30
	}

	// What's in a file, ready to import, with what had to be skipped or left off
	function readCSV(text, today) {
		const rows = parseCSV(text);
		if (!rows.length) return { error: 'That file is empty.' };
		const head = rows[0].map(h => h.trim().toLowerCase()), columnAt = {};
		for (const k in NAMES) {  // the first name in each list wins, so Entry beats Notes
			const name = NAMES[k].find(n => head.includes(n));
			columnAt[k] = name ? head.indexOf(name) : -1;
		}
		if (columnAt.date < 0 || columnAt.text < 0) return { error: 'The first row needs column names, with at least Date and Entry. The Guide shows how.' };
		const found = {}, notes = { noDate: 0, future: 0, empty: 0, emoji: 0, rating: 0, repeats: 0 };
		for (const r of rows.slice(1)) {
			const cell = k => columnAt[k] < 0 ? '' : (r[columnAt[k]] || '').trim();
			const date = toDate(cell('date')), text = cell('text');
			if (!date) { notes.noDate++; continue; }
			if (date > today) { notes.future++; continue; }
			if (!text) { notes.empty++; continue; }
			const e = checkEmoji(cell('emoji')), rating = toRating(cell('rating'));
			if (e.error) notes.emoji++;
			if (rating === null) notes.rating++;
			if (found[date]) notes.repeats++;
			const lat = coord(cell('lat'), 90), lng = coord(cell('lng'), 180), both = lat !== '' && lng !== '';
			found[date] = { date, text, title: cell('title'), emoji: e.emoji || '', rating: rating || 0, location: cell('location'), lat: both ? lat : '', lng: both ? lng : '' };
		}
		return { entries: Object.values(found).sort((a, b) => a.date.localeCompare(b.date)), notes };
	}

	return { TABLE, COLUMNS, dayNumber, addDays, words, checkEmoji, toRating, row, fromTable, newest, recentEmojis, places, streaks, memories, calendar, chart, readCSV };
})();
