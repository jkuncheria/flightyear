(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const canvas = $('film'), city = $('city'), menu = $('suggestions');
  const year = $('year'), route = $('route'), scrub = $('scrub');
  const pasteBox = $('pasteBox'), saveBox = $('saveBox');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const maxStops = 75;
  const now = new Date().getFullYear();
  for (let n = now; n >= 1950; n--) year.add(new Option(n, n));
  year.add(new Option('No year', ''));

  let globe, stops = [], example = true, undo = null;
  let resultURL, exporting = false, controller;
  let playhead = 0, started = 0, raf = 0;
  const message = text => $('message').textContent = text;
  const svg = icon => '<svg aria-hidden="true"><use href="#' + icon + '"/></svg>';
  const flag = iso => [...iso].map(x => String.fromCodePoint(x.charCodeAt(0) + 127397)).join('');
  function element(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }

  function seek(t) {
    playhead = Math.min(t, globe.duration);
    globe.draw(playhead);
    scrub.value = playhead;
    scrub.style.setProperty('--pos', (globe.duration ? playhead / globe.duration * 100 : 0) + '%');
    const left = Math.max(0, Math.ceil(globe.duration - playhead));
    $('duration').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
  }
  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
    $('toggle').innerHTML = svg('play');
    $('toggle').setAttribute('aria-label','Play');
  }
  function play() {
    if (!globe?.duration || exporting) return;
    pause();
    if (playhead >= globe.duration - .01) seek(0);
    started = performance.now() - playhead * 1000;
    $('toggle').innerHTML = svg('pause');
    $('toggle').setAttribute('aria-label','Pause');
    let last = 0;
    function frame(ts) {
      if (ts - last >= 31) {
        seek(Math.max(0, (ts - started) / 1000));
        last = ts;
      }
      if (playhead >= globe.duration) pause();
      else raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
  }
  function toggle() { if (raf) pause(); else play(); }
  $('toggle').onclick = canvas.onclick = toggle;
  scrub.oninput = () => { pause(); seek(+scrub.value); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });

  function expand(on) {
    document.body.classList.toggle('expanded', on);
    $('expand').setAttribute('aria-label', on ? 'Close preview' : 'Expand preview');
    $('expand').innerHTML = svg(on ? 'close' : 'fullscreen');
    for (const el of document.querySelectorAll('header,footer,.intro,.editor')) el.inert = on;
    $('expand').focus({preventScroll:true});
  }
  $('expand').onclick = () => expand(!document.body.classList.contains('expanded'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('expanded')) expand(false);
  });
  document.addEventListener('click', e => {
    // The expand button replaces its SVG during the click. Use the original event path.
    if (document.body.classList.contains('expanded') && !e.composedPath().includes($('player'))) expand(false);
  });

  function stopButton(kind, name, icon) {
    const btn = element('button', kind);
    btn.setAttribute('aria-label', name);
    btn.title = name;
    btn.innerHTML = svg(icon);
    return btn;
  }
  function list() {
    route.replaceChildren();
    $('count').textContent = example ? 'Example route' : stops.length + (stops.length === 1 ? ' stop' : ' stops') + ' in travel order';
    $('clear').textContent = !stops.length ? (undo ? 'Undo clear' : 'Try example') : (example ? 'Clear example' : 'Clear');
    if (!stops.length) {
      route.append(element('li', 'placeholder', 'Start with your departure city. Add at least one destination.'));
    }
    stops.forEach((s,i) => {
      const li = element('li');
      const name = element('div', 'name', s.name);
      name.append(element('small', '', s.country));
      name.title = [s.name, s.region, s.country].filter(Boolean).join(', ');
      const remove = stopButton('remove', 'Remove ' + s.name, 'close');
      remove.onclick = () => {
        const next = stops.slice();
        next.splice(i,1);
        update(next);
        (route.children[Math.min(i,next.length-1)]?.querySelector('.remove') || city).focus({preventScroll:true});
      };
      const move = stopButton('handle', 'Move ' + s.name + ' with drag or arrow keys', 'drag');
      move.onkeydown = e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        reorder(i, i + (e.key === 'ArrowDown' ? 1 : -1));
      };
      move.onpointerdown = e => {
        if (e.button !== 0) return;
        e.preventDefault();
        move.setPointerCapture(e.pointerId);
        let target = i;
        move.onpointermove = ev => {
          const bounds = route.getBoundingClientRect();
          if (ev.clientY < bounds.top + 24) route.scrollTop -= 9;
          if (ev.clientY > bounds.bottom - 24) route.scrollTop += 9;
          const y = Math.max(bounds.top + 2, Math.min(bounds.bottom - 2, ev.clientY));
          const row = document.elementFromPoint(bounds.left + 10, y)?.closest('li');
          if (row?.parentNode !== route) return;
          route.children[target]?.classList.remove('dragging');
          row.classList.add('dragging');
          target = [...route.children].indexOf(row);
        };
        move.onpointerup = move.onpointercancel = ev => {
          move.onpointermove = null;
          route.children[target]?.classList.remove('dragging');
          if (ev.type === 'pointerup') reorder(i,target);
        };
      };
      li.append(element('span','index',String(i+1)),element('span','flag',flag(s.iso)),name,move,remove);
      route.append(li);
    });
  }

  function reorder(i,j) {
    if (j < 0 || j >= stops.length || i === j) return;
    const next = stops.slice();
    next.splice(j,0,next.splice(i,1)[0]);
    update(next);
    route.children[j]?.querySelector('.handle').focus();
  }
  function update(next, options={}) {
    pause();
    message('');
    if (next.length > maxStops) { message('Use up to ' + maxStops + ' stops per video.'); return; }
    if (stops.length && !next.length) undo = {stops,example};
    if (next.length) undo = null;
    stops = next;
    example = !!options.example;
    list();
    if (options.bottom) route.scrollTop = route.scrollHeight;
    globe.setRoute(stops, year.value);
    const ready = globe.duration > 0;
    scrub.disabled = $('toggle').disabled = $('export').disabled = !ready;
    scrub.max = globe.duration || 1;
    $('export').querySelector('span').textContent = example ? 'Start my route' : 'Download video';
    $('export').querySelector('use').setAttribute('href', example ? '#start' : '#download');
    if (stops.length > 1 && !ready) message('Add a different city for the next stop.');
    if (stops.length > globe.points.length && ready) message('Consecutive stops in the same city are shown once.');
    seek(options.example ? globe.previewTime : 0);
    if (ready && !reduceMotion) play();
  }
  function demo() {
    update(['London','Lisbon','Athens','Cairo','Dubai'].map(Cities.match), {example:true});
  }
  $('clear').onclick = () => {
    if (stops.length) { update([]); city.focus(); }
    else if (undo) update(undo.stops, {example:undo.example});
    else demo();
  };
  year.onchange = () => update(stops,{example});

  let matches = [], selected = 0;
  function closeList() {
    menu.hidden = true;
    city.setAttribute('aria-expanded','false');
    city.removeAttribute('aria-activedescendant');
  }
  function addStop(item) {
    closeList();
    if (!item) return;
    if (!example && stops.at(-1)?.id === item.id) { message('This is already the last stop.'); return; }
    update(example ? [item] : [...stops,item], {bottom:true});
    city.value = '';
    city.focus({preventScroll:true});
  }
  function selectMatch(i) {
    if (!matches.length) return;
    selected = (i + matches.length) % matches.length;
    [...menu.children].forEach((el,j) => el.setAttribute('aria-selected',String(j === selected)));
    const el = menu.children[selected];
    city.setAttribute('aria-activedescendant',el.id);
    if (el.offsetTop < menu.scrollTop) menu.scrollTop = el.offsetTop;
    else if (el.offsetTop + el.offsetHeight > menu.scrollTop + menu.clientHeight) menu.scrollTop = el.offsetTop + el.offsetHeight - menu.clientHeight;
  }
  function suggest() {
    if (!city.value.trim()) return closeList();
    const hits = Cities.suggest(city.value);
    matches = hits.map(hit => hit.city);
    menu.replaceChildren();
    const rect = city.getBoundingClientRect();
    menu.classList.toggle('above', rect.bottom > (window.visualViewport?.height || innerHeight) * .62);
    hits.forEach(({city:s, code, name:airportName},i) => {
      const item = element('div');
      item.id = 'match-' + i;
      item.setAttribute('role','option');
      const name = element('b','',code ? s.name + ' · ' + code : s.name);
      const detail = airportName ? airportName + ' · ' + s.country : [s.region,s.country].filter(Boolean).join(', ');
      name.append(element('small','',detail));
      item.append(element('span','flag',flag(s.iso)),name);
      item.onmousedown = ev => ev.preventDefault();
      item.onmousemove = () => selectMatch(i);
      item.onclick = () => addStop(s);
      menu.append(item);
    });
    if (!matches.length) menu.append(element('div','empty','No matches. Try a city, airport name or three-letter code.'));
    menu.hidden = false;
    city.setAttribute('aria-expanded','true');
    menu.scrollTop = 0;
    selectMatch(0);
  }
  city.oninput = city.onfocus = suggest;
  city.onkeydown = e => {
    if (e.key === 'Escape') closeList();
    if (e.isComposing || menu.hidden) return;
    if (e.key === 'Enter') { e.preventDefault(); addStop(matches[selected]); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); selectMatch(selected + (e.key === 'ArrowDown' ? 1 : -1));
    }
  };
  document.addEventListener('pointerdown', e => { if (!e.target.closest('.lookup')) closeList(); });
  document.addEventListener('focusin', e => { if (!e.target.closest('.lookup')) closeList(); });

  const splitList = t => t.split(/\r?\n|[,;→➜✈>]|->|[ \t]+[-–—][ \t]+/u).map(s=>s.trim()).filter(Boolean);
  function readList() {
    const raw = splitList($('pasted').value);
    const summary = $('reads');
    const prior = $('append').checked ? stops : [];
    const tooMany = raw.length + prior.length > maxStops;
    const parsed = tooMany ? [] : raw.map(Cities.match);
    const bad = tooMany ? [] : raw.filter((_,i) => !parsed[i]);
    const error = tooMany ? 'Use up to ' + maxStops + ' stops per video.' :
      bad.length ? 'Try a city or three-letter airport code for ' + bad.join(', ') : '';
    summary.classList.toggle('error', !!error);
    summary.textContent = error || parsed.map(s => s.name + ' (' + s.iso + ')').join(' → ');
    $('useList').disabled = !!error || !parsed.length;
    $('useList').textContent = $('append').checked ? 'Add stops' : 'Use this route';
    return error ? null : prior.concat(parsed);
  }
  function paste(text='') {
    pause(); closeList();
    $('pasted').value = text;
    $('append').checked = !example && !!stops.length;
    $('append').parentNode.hidden = example || !stops.length;
    readList();
    pasteBox.showModal();
  }
  $('paste').onclick = () => paste();
  city.onpaste = e => {
    const text = e.clipboardData.getData('text');
    if (splitList(text).length > 1) { e.preventDefault(); paste(text); }
  };
  $('pasted').oninput = $('append').onchange = readList;
  $('pasteForm').onsubmit = e => {
    e.preventDefault();
    const next = readList();
    if (!next?.length) return;
    pasteBox.close();
    city.value = '';
    update(next,{bottom:true});
  };
  for (const box of [pasteBox,saveBox]) {
    box.querySelector('.dismiss').onclick = () => box.close();
  }
  saveBox.onclose = () => controller?.abort();
  $('export').onclick = async () => {
    if (exporting || !globe?.duration) return;
    if (example) { update([]); city.focus(); return; }
    pause();
    exporting = true;
    const originalTime = playhead;
    const progress = $('progress'), save = $('save'), share = $('share');
    if (resultURL) URL.revokeObjectURL(resultURL);
    controller = new AbortController();
    $('saveTitle').textContent = 'Making your video';
    $('saveNote').textContent = 'Keep this tab open while the globe renders.';
    progress.hidden = false;
    progress.value = 0;
    save.hidden = share.hidden = $('follow').hidden = true;
    saveBox.showModal();
    try {
      const result = await encodeFlight(canvas, globe, value => {
        progress.value = value;
        $('saveTitle').textContent = 'Making your video · ' + Math.floor(value*100) + '%';
      }, controller.signal);
      if (controller.signal.aborted || !saveBox.open) return;
      const name = 'flightyear' + (year.value ? '-' + year.value : '') + '.' + result.ext;
      resultURL = URL.createObjectURL(result.blob);
      $('saveTitle').textContent = 'Your video is ready';
      $('saveNote').textContent = 'A silent vertical video, ready for your own music. Add a track when you post it.';
      save.href = resultURL; save.download = name;
      save.querySelector('span').textContent = 'Save ' + result.ext.toUpperCase() + ' · ' + (result.blob.size/1e6).toFixed(1) + ' MB';
      save.hidden = $('follow').hidden = false;
      save.focus();
      const file = new File([result.blob], name, {type:result.blob.type});
      if (navigator.canShare?.({files:[file]})) {
        share.hidden = false;
        share.onclick = async () => {
          try { await navigator.share({files:[file]}); }
          catch(e) { if (e.name !== 'AbortError') $('saveNote').textContent = 'Save the video first, then share the file from your device.'; }
        };
      }
    } catch (e) {
      if (e.name !== 'AbortError') {
        $('saveTitle').textContent = 'Export interrupted';
        $('saveNote').textContent = e.message || 'Try the latest version of Chrome or Safari.';
      }
    } finally {
      progress.hidden = true;
      controller = null;
      exporting = false;
      seek(originalTime);
    }
  };

  async function start() {
    const image = new Image();
    image.src = 'assets/earth.jpg';
    await Promise.all([Cities.load(), image.decode(), document.fonts.ready]);
    globe = new FlightGlobe(canvas, image);
    demo();
    $('loading').hidden = true;
    $('clear').disabled = city.disabled = $('paste').disabled = false;
  }
  start().catch(e => {
    console.error(e);
    $('loading').textContent = 'Couldn’t load the map. Check your connection and reload.';
  });
})();
