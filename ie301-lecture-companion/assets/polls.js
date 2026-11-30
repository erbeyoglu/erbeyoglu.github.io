/* Polls share the classroom RTDB but have a separate session lifecycle.
   Immutable timestamped votes let closure keep the latest on-time vote per
   browser even when an earlier request finishes after voting closes. */
(() => {
  'use strict';
  if(window.IE301_RELEASES?.blocked){
    document.title='IE301 · Pre-class thinking warm-up';
    document.querySelector('.learning-header h1').textContent='IE301 · Pre-class thinking warm-up';
    document.querySelector('.learning-header .sub').textContent='Short reasoning questions for the week';
    return;
  }
  const params = new URLSearchParams(location.search);
  const isHost = params.get('host') === '1';
  if (isHost) document.body.classList.add('poll-host');
  const week = MODELING.weeks.includes(params.get('week')) ? params.get('week') : MODELING.weeks[0];
  const localPage=location.protocol==='file:' || ['localhost','127.0.0.1','::1'].includes(location.hostname);
  const isClassPreview=params.get('class')==='1' && (localPage || window.IE301_RELEASES?.isOpen(week));
  const DB = (window.CLASSROOM_DB || '').replace(/\/$/, '');
  const ACTIVITIES = window.LESSON_ACTIVITIES || {};
  const deckHost = isHost && parent !== window && params.get('deck') === '1';
  const $ = id => document.getElementById(id);
  const escape = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const save = (k,v) => { try { localStorage.setItem(k,v); } catch {} };
  const uuid = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), v => v.toString(16).padStart(2,'0')).join('');
  const device = read('ie301-poll-device') || uuid();
  save('ie301-poll-device', device);
  const hostKey = 'ie301-poll-host:' + week;
  let code = (params.get('session') || '').toUpperCase();
  if (code && !/^[A-Z0-9]{4,8}$/.test(code)) code = 'INVALID';
  let meta = null, snapshot = null, votes = {}, selected = params.get('q');
  let selectionPinned = !!MODELING.get(selected), hostRestored = false;
  if ((isHost || code) && (!MODELING.get(selected) || MODELING.get(selected).week !== week)) selected = MODELING.forWeek(week)[0].id;
  let choice = null, savedChoice = null, busy = false, ready = false, offline = false, lastMessage = '';
  let renderKey = '', generation = 0, timer;
  const serverTime = () => ({'.sv':'timestamp'});
  const path = suffix => '/sessions/' + code + '/poll/' + suffix;
  const sessionPath = suffix => '/sessions/' + code + '/' + suffix;

  async function request(url, method = 'GET', value, headers = {}) {
    if (!DB) throw new Error('Live voting is not configured. Use the practice view.');
    const ctrl = new AbortController(), timeout = setTimeout(() => ctrl.abort(), 8000);
    try {
      const response = await fetch(DB + url + '.json', {method, signal:ctrl.signal,
        headers: {...(method !== 'GET' ? {'Content-Type':'application/json'} : {}), ...headers},
        ...(value === undefined ? {} : {body:JSON.stringify(value)})});
      if (!response.ok) throw new Error(response.status === 412 ? 'This lesson changed in another instructor view. Refreshing before you try again.' : 'Cannot reach the classroom database. Check your connection and retry.');
      return {data:await response.json(), etag:response.headers.get('ETag')};
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Connection timed out. Your last confirmed answer is kept.');
      throw error;
    } finally { clearTimeout(timeout); }
  }
  const get = async suffix => (await request(path(suffix))).data;
  const put = async (suffix, value) => (await request(path(suffix),'PUT',value)).data;
  const sessionGet = async suffix => (await request(sessionPath(suffix))).data;
  const sessionPut = async (suffix, value) => (await request(sessionPath(suffix),'PUT',value)).data;
  function activityFor(key) {
    const activity=ACTIVITIES[key];
    if (!activity || activity.key !== key || !MODELING.weeks.includes(activity.week) ||
      !/^[a-z0-9_-]+$/i.test(String(activity.id || '')) || !String(activity.title || '').trim()) return null;
    return activity;
  }
  function activityFromMeta(value=meta) {
    const activity=value?.activity, catalog=activity && activityFor(activity.key);
    if (!catalog || catalog.week !== activity.week || catalog.id !== activity.id ||
      catalog.scored !== activity.scored || catalog.title !== activity.title || catalog.mode !== activity.mode || !value.roundId ||
      activity.roundId !== value.roundId) return null;
    return catalog;
  }
  function postLessonState() {
    if (!deckHost) return;
    parent.postMessage({type:'ie301-lesson-state',code,meta,busy,offline,message:lastMessage}, '*');
  }
  function commandResult(requestId, ok, message) {
    if (!deckHost || !requestId) return;
    parent.postMessage({type:'ie301-lesson-command-result',requestId,ok,message}, '*');
  }
  function status(message, bad = false) {
    lastMessage=message;
    $('poll-connection').textContent = message;
    $('poll-connection').className = bad ? 'learning-error' : 'learning-muted';
    postLessonState();
  }
  function currentQuestion() { return MODELING.get(meta?.questionId || selected); }
  function aggregate(tree, q, cutoff = Infinity) {
    const counts = Array(q.options.length + 1).fill(0), choices = {};
    for (const [id, events] of Object.entries(tree || {})) {
      const valid = Object.entries(events || {}).filter(([,v]) => v && Number.isInteger(v.choice) &&
        v.choice >= 0 && v.choice <= q.options.length && Number.isFinite(v.at) && v.at <= cutoff);
      valid.sort((a,b) => a[1].at - b[1].at || (a[1].order || 0) - (b[1].order || 0) || a[0].localeCompare(b[0]));
      if (valid.length) { const v = valid[valid.length-1][1]; choices[id]=v.choice; counts[v.choice]++; }
    }
    return {counts,choices,total:Object.keys(choices).length};
  }
  const labels = q => [...q.options, 'Not sure yet'];
  function questionHTML(q, answerButtons, practice = false, bank = MODELING) {
    const number=bank.forWeek(q.week).findIndex(x=>x.id===q.id)+1;
    const label=practice ? `${q.challenge ? 'Extra · ' : q.stretch ? 'Stretch · ' : ''}Question ${number} of ${bank.forWeek(q.week).length}` : `${q.optional ? 'Reserve' : 'Core'} checkpoint`;
    return `<div class="learning-eyebrow">Week ${Number(q.week.slice(4))} · ${label}</div>
      <h2>${escape(q.title)}</h2><p class="learning-context">${escape(q.context)}</p>
      <p><strong>${escape(q.prompt)}</strong></p><div class="learning-choices">` +
      labels(q).map((label,i) => answerButtons
        ? `<button class="learning-choice" data-choice="${i}" aria-pressed="false"><span class="learning-letter">${i < q.options.length ? String.fromCharCode(65+i) : '?'}</span><span>${escape(label)}</span></button>`
        : `<div class="learning-choice"><span class="learning-letter">${i < q.options.length ? String.fromCharCode(65+i) : '?'}</span><span>${escape(label)}</span></div>`).join('') + '</div>';
  }
  // A question with answer null has no correct option (modeling-data.js).
  const hasAnswer = q => q.answer !== null;
  function explanations(q, includeConnection = false) {
    if (!hasAnswer(q)) return '<h3>No right or wrong answer</h3>' + q.explanations.map(note => `<p>${escape(note)}</p>`).join('');
    return `<h3>Answer: ${String.fromCharCode(65+q.answer)}</h3><p><strong>${escape(q.options[q.answer])}</strong></p>
      <ol class="learning-explanations" type="A">${q.explanations.map((e,i) => `<li>${i===q.answer ? '<b>Correct.</b> ' : ''}${escape(e)}</li>`).join('')}</ol>`+
      (includeConnection && q.todayConnection ? `<div class="learning-notice"><strong>Keep this idea for today:</strong> ${escape(q.todayConnection)}</div>` : '');
  }
  function showResults(q, snap, includeConnection = false) {
    $('poll-results').hidden = false;
    const table = snap ? `<h2>Class responses · ${snap.total}</h2><table class="learning-results"><thead><tr><th>Choice</th><th>Responses</th><th>Share</th></tr></thead><tbody>${labels(q).map((label,i) => {
      const n=snap.counts[i] || 0, percent=snap.total ? Math.round(100*n/snap.total) : 0;
      return `<tr class="${i===q.answer ? 'correct' : ''}"><td>${i===q.answer ? '✓ ' : ''}${escape(label)}<div class="bar" style="--share:${percent}%"></div></td><td>${n}</td><td>${percent}%</td></tr>`;
    }).join('')}</tbody></table>` : '';
    const own = snap?.choices?.[device];
    const ownText = !isHost && snap ? `<p class="learning-notice">${own === undefined ? 'No answer from this browser was included before voting closed.' : 'Your recorded answer: '+escape(labels(q)[own])}</p>` : '';
    $('poll-results').innerHTML = table + ownText + explanations(q,includeConnection);
  }
  function choose(index) {
    choice=index;
    document.querySelectorAll('[data-choice]').forEach(b => b.setAttribute('aria-pressed',String(Number(b.dataset.choice)===index)));
    const btn=$('poll-submit'); if (btn) btn.disabled = busy;
  }
  function bindChoices() {
    document.querySelectorAll('[data-choice]').forEach(b => b.onclick=() => choose(Number(b.dataset.choice)));
  }
  function selectorHTML() {
    return `<label for="poll-select">Question</label><select id="poll-select">${MODELING.forWeek(week).map(q => `<option value="${q.id}">${q.optional?'Reserve · ':''}${escape(q.title)}</option>`).join('')}</select>`;
  }
  function setupHost() {
    const toggle=document.createElement('button');toggle.id='poll-panel-toggle';toggle.textContent='Hide QR panel';toggle.setAttribute('aria-expanded','true');
    document.querySelector('.learning-header').appendChild(toggle);
    toggle.onclick=()=>{const hidden=document.body.classList.toggle('poll-panel-hidden');toggle.textContent=hidden?'Show QR panel':'Hide QR panel';toggle.setAttribute('aria-expanded',String(!hidden));};
    $('poll-controls').innerHTML = `<div class="learning-eyebrow">Instructor · Week ${Number(week.slice(4))}</div><div id="poll-join" hidden></div><p id="poll-host-count" role="status" aria-live="polite"></p><p id="lesson-controller-state" class="learning-muted" hidden></p>
      <button id="poll-start" class="primary">Start lesson session</button>
      <details id="poll-settings"><summary>Session &amp; question controls</summary>${selectorHTML()}
      <div class="learning-actions"><button id="poll-next">Next core question</button><button id="poll-end" hidden>End session</button><button id="poll-local">Practice / offline explanation</button></div>
      <button id="poll-history-load">Review past rounds</button><div id="poll-history"></div></details>
      <dialog id="poll-qr-dialog" class="learning-qr-dialog"><button id="poll-qr-dismiss">Back to question</button><h2 id="poll-big-code"></h2><div id="poll-big-qr"></div><p>Scan once. Keep the page open for this lesson.</p></dialog>`;
    const voting=document.createElement('div');voting.id='poll-voting-controls';voting.className='learning-actions';
    voting.innerHTML='<button id="poll-open" class="primary">Open voting</button><button id="poll-close">Close voting</button><button id="poll-reveal">Reveal results</button><button id="poll-wait">Continue to lesson</button>';
    $('poll-app').insertBefore(voting,$('poll-question'));
    $('poll-qr-dismiss').onclick=()=>$('poll-qr-dialog').close();
    $('poll-select').value=selected;
    $('poll-select').onchange=() => {selected=$('poll-select').value; selectionPinned=true; if (!meta || ['waiting','ended'].includes(meta.phase)) renderQuestion(true);};
    $('poll-start').onclick=() => action(startSession);
    $('poll-open').onclick=() => action(openQuestion);
    $('poll-close').onclick=() => action(closeQuestion);
    $('poll-reveal').onclick=() => action(async()=>{await ensureSnapshot(); await changeMeta({phase:'revealed'});});
    $('poll-wait').onclick=() => action(async()=>{
      if (meta?.phase==='activity') await closeActivity(meta.activity?.key);
      if (meta?.phase==='open') await closeQuestion();
      if (meta?.phase==='closed') await ensureSnapshot();
      if (meta && meta.phase!=='ended') await changeMeta({phase:'waiting'});
      parent.postMessage({type:'ie301-poll-continue'}, '*');
    });
    $('poll-end').onclick=() => action(endLesson);
    $('poll-next').onclick=() => action(async()=>{ const all=MODELING.forWeek(week).filter(q=>!q.optional), i=all.findIndex(q=>q.id===selected); selected=all[(i+1)%all.length].id; $('poll-select').value=selected; if(meta && ['closed','revealed'].includes(meta.phase)){await ensureSnapshot();await changeMeta({phase:'waiting'});} });
    $('poll-history-load').onclick=() => action(async()=>{
      const rounds=await get('rounds');
      const past=Object.values(rounds||{}).map(r=>r.snapshot).filter(s=>s && MODELING.get(s.questionId)).sort((a,b)=>a.closedAt-b.closedAt);
      $('poll-history').innerHTML=past.length ? past.map((s,i)=>{const q=MODELING.get(s.questionId);return `<details><summary>Round ${i+1} · ${escape(q.title)} · ${s.total} responses</summary><p>${s.counts.map((n,j)=>(j<q.options.length?String.fromCharCode(65+j):'?')+': '+n).join(' · ')}</p>${hasAnswer(q) ? `<p>Answer: ${String.fromCharCode(65+q.answer)}</p>` : ''}</details>`;}).join('') : '<p>No closed rounds yet.</p>';
    });
    $('poll-local').onclick=() => { const url = new URL(location.href); url.search='?class=1&week='+week+'&q='+selected+'&theme=projector'; window.open(url.href,'_blank','noopener'); };
    renderHost();
  }
  function renderHost() {
    if (!isHost || !$('poll-start')) return;
    const active=meta && meta.phase!=='ended';
    $('poll-start').hidden=!!active; $('poll-start').disabled=busy || !DB;
    $('poll-end').hidden=!active || deckHost; $('poll-end').disabled=busy || offline;
    $('poll-open').disabled=busy || offline || !active || meta.phase==='open';
    $('poll-close').disabled=busy || offline || meta?.phase!=='open';
    $('poll-reveal').disabled=busy || offline || meta?.phase!=='closed';
    $('poll-wait').disabled=busy || offline || !active;
    $('poll-select').disabled=busy || meta?.phase==='open';
    $('poll-next').disabled=busy || meta?.phase==='open';
    $('poll-history-load').disabled=busy || offline || !meta || meta.phase==='open';
    $('poll-history').hidden=meta?.phase==='open';
    const join=$('poll-join'); join.hidden=!active;
    if (active && join.dataset.code!==code) {
      const base=window.CLASSROOM_PUBLIC_BASE || new URL('.',location.href).href;
      const url=base.replace(/\/?$/,'/')+'polls.html?session='+code;
      const qr=qrcode(0,'M');qr.addData(url);qr.make();
      join.innerHTML=`<div class="learning-qr"><button id="poll-qr-enlarge" aria-label="Show large QR code">${qr.createSvgTag({cellSize:4,margin:16})}</button><div><div class="learning-code">${code}</div><p>Scan once for this lesson. Tap the QR to enlarge.</p><a class="learning-url" href="${escape(url)}" target="_blank" rel="noopener">Open student join page</a></div></div>`;
      $('poll-qr-enlarge').onclick=()=>{$('poll-big-code').textContent=code;$('poll-big-qr').innerHTML=qr.createSvgTag({cellSize:8,margin:32});$('poll-qr-dialog').showModal();};
      join.dataset.code=code;
    }
    const q=currentQuestion(), activeActivity=activityFromMeta();
    $('poll-host-count').textContent=meta?.phase==='open' ? aggregate(votes,q).total+' browsers have submitted · choices stay hidden until reveal' : meta?.phase==='activity' && activeActivity ? 'Activity open · '+activeActivity.title+' · '+code : active ? 'Session '+code+' · '+meta.phase : 'Start a session for live voting, or open the offline practice view.';
    const controller=$('lesson-controller-state');
    if (controller) {
      controller.hidden=!deckHost;
      controller.textContent=meta?.phase==='activity' && activeActivity ? 'Shared lesson activity is open: '+activeActivity.title : active ? 'Shared lesson controller · '+meta.phase : 'Shared lesson controller is ready.';
    }
    postLessonState();
  }
  function renderQuestion(force=false) {
    const q=currentQuestion();
    const phase=meta?.phase || 'preview';
    document.body.classList.toggle('poll-revealed', phase==='revealed');
    const activeActivity=activityFromMeta();
    document.body.classList.toggle('lesson-activity-active', !isHost && phase==='activity' && !!activeActivity);
    const key=[phase,q?.id,meta?.roundId,activeActivity?.key].join(':');
    if (!force && key===renderKey) return;
    renderKey=key; $('poll-results').hidden=true;
    if (!isHost && phase==='activity') {
      if (!activeActivity) {
        $('poll-question').hidden=false;
        $('poll-question').innerHTML='<h2>This activity is unavailable.</h2><p>Wait for your instructor to reopen it.</p>';
        return;
      }
      const url=new URL(activeActivity.week+'.html',location.href);
      url.searchParams.set('class',code);url.searchParams.set('w',activeActivity.id);
      url.searchParams.set('round',meta.roundId);url.searchParams.set('lesson','1');
      if (activeActivity.mode) url.searchParams.set('mode',activeActivity.mode);
      $('poll-question').hidden=false;
      // renderKey prevents an unchanged activity iframe from losing student state on refresh.
      $('poll-question').innerHTML='<iframe id="lesson-activity-frame" class="lesson-activity-frame" title="'+escape(activeActivity.title)+'" src="'+escape(url.href)+'"></iframe>';
      return;
    }
    if (!isHost && meta && ['waiting','ended'].includes(phase)) {
      $('poll-question').hidden=false;
      const quizCode=typeof meta.quizCode==='string' && /^[A-Z0-9]{4,8}$/.test(meta.quizCode) ? meta.quizCode : '';
      const switchCard=quizCode ? '<div class="learning-notice"><p><b>Your instructor started the end-of-lesson quiz.</b></p>'+
        '<p><a class="primary-link" href="quiz.html?quiz='+quizCode+'">Join the quiz →</a></p></div>' : '';
      $('poll-question').innerHTML=switchCard + (phase==='ended' ? '<h2>This lesson session has ended.</h2><p>Scan your instructor’s QR for the next lesson.</p>' : '<h2>You’re connected.</h2><p>Keep this page open. The next question or activity will appear here when your instructor opens it.</p>');
      return;
    }
    if(!q) { $('poll-question').hidden=true; return; }
    $('poll-question').hidden=false;
    if (isHost) {
      if (phase==='activity') {
        $('poll-question').innerHTML=activeActivity ? '<div class="learning-eyebrow">Shared lesson activity</div><h2>'+escape(activeActivity.title)+'</h2><p>Use the activity controls in the current lecture slide. Students join through the stable lesson QR.</p>' : '<h2>Activity details are unavailable.</h2>';
        return;
      }
      const display=phase==='waiting' || phase==='ended' ? MODELING.get(selected) : q;
      $('poll-question').innerHTML=questionHTML(display,false);
      if(phase==='revealed' && snapshot)showResults(q,snapshot);
      return;
    }
    const open=phase==='open';
    choice=null; savedChoice=null;
    $('poll-question').innerHTML=questionHTML(q,open) + (open
      ? '<button id="poll-submit" class="primary" disabled>Submit choice</button><p id="poll-feedback" role="status" aria-live="polite"></p>'
      : '<p class="learning-notice">Voting is closed. Waiting for your instructor to reveal the explanation.</p>');
    if(open) {
      const cached=read('ie301-vote:'+code+':'+meta.roundId);
      if(cached!==null && Number.isInteger(+cached) && +cached>=0 && +cached<=q.options.length){savedChoice=+cached; choose(savedChoice); $('poll-feedback').textContent='Last confirmed answer on this browser is selected. You may change it while voting is open.';}
      bindChoices(); $('poll-submit').onclick=submit;
    }
    if(phase==='revealed' && snapshot)showResults(q,snapshot);
  }
  async function readMetaWithTag() {
    return request(path('meta'),'GET',undefined,{'X-Firebase-ETag':'true'});
  }
  async function changeMeta(patch, validate) {
    // Always derive a host change from the latest value. Firebase gives an ETag in
    // production; the header is omitted for lightweight/local test doubles.
    const current=await readMetaWithTag();
    const base=current.data;
    if (!base || base.version!==1) throw new Error('This lesson session is unavailable. Refresh and try again.');
    if (meta && Number(base.revision || 0)!==Number(meta.revision || 0)) {
      meta=base;renderHost();renderQuestion(true);
      throw new Error('This lesson changed in another instructor view. Refreshing before you try again.');
    }
    if (validate) validate(base);
    const next={...base,...patch,revision:(base.revision||0)+1,updatedAt:serverTime()};
    const headers=current.etag ? {'if-match':current.etag} : {};
    await request(path('meta'),'PUT',next,headers);
    meta=await get('meta'); renderHost(); renderQuestion(true);
  }
  async function startSession() {
    generation++;
    const alphabet='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    for(let tries=0;tries<6;tries++) {
      code=Array.from(crypto.getRandomValues(new Uint8Array(6)),v=>alphabet[v%32]).join('');
      const url='/sessions/'+code;
      const existing=await request(url,'GET',undefined,{'X-Firebase-ETag':'true'});
      if(existing.data)continue;
      const initial={version:1,week,phase:'waiting',revision:1,updatedAt:serverTime()};
      await request(url,'PUT',{poll:{meta:initial}},{'if-match':existing.etag || 'null_etag'});
      meta=await get('meta'); votes={}; snapshot=null; save(hostKey,code); ready=true;
      status('Session started. Students can join while you continue teaching.'); return;
    }
    throw new Error('Could not reserve a session code. Try again.');
  }
  async function openQuestion() {
    if(!MODELING.get(selected) || MODELING.get(selected).week!==week)throw new Error('Choose a question from this week.');
    if (meta?.phase==='ended') throw new Error('Start a new lesson session before opening a poll.');
    if (meta?.phase==='activity') await closeActivity(meta.activity?.key);
    if (meta?.phase==='closed' || meta?.phase==='revealed') await ensureSnapshot();
    votes={};snapshot=null;
    await changeMeta({phase:'open',questionId:selected,roundId:uuid(),closedAt:null,activity:null}, base=>{
      if (base.phase==='ended') throw new Error('Start a new lesson session before opening a poll.');
    });
  }
  async function ensureSnapshot() {
    if(!meta?.roundId || !['closed','revealed'].includes(meta.phase))return;
    snapshot=await get('rounds/'+meta.roundId+'/snapshot');
    if(!snapshot) {
      const tree=await get('rounds/'+meta.roundId+'/answers');
      snapshot={...aggregate(tree,MODELING.get(meta.questionId),meta.closedAt),questionId:meta.questionId,roundId:meta.roundId,closedAt:meta.closedAt};
      await put('rounds/'+meta.roundId+'/snapshot',snapshot);
    }
  }
  async function closeQuestion() {
    if (meta?.phase!=='open') return;
    await changeMeta({phase:'closed',closedAt:serverTime()});
    await ensureSnapshot();
  }
  async function openActivity(key) {
    const activity=activityFor(key);
    if (!activity || activity.week!==week) throw new Error('That activity is not available for this lesson week.');
    if (meta?.phase==='ended') throw new Error('Start a new lesson session before opening an activity.');
    if (meta?.phase==='activity') {
      if (meta.activity?.key===key) throw new Error('This activity is already open.');
      await closeActivity(meta.activity?.key);
    }
    if (meta?.phase==='open') await closeQuestion();
    if (meta?.phase==='closed' || meta?.phase==='revealed') await ensureSnapshot();
    const roundId=uuid();
    const descriptor={key:activity.key,week:activity.week,id:activity.id,title:activity.title,scored:activity.scored,roundId};
    if (activity.mode) descriptor.mode=activity.mode;
    await sessionPut('activityRounds/'+roundId+'/meta',{
      activityKey:activity.key,week:activity.week,widgetId:activity.id,scored:activity.scored,
      phase:'open',openedAt:serverTime(),closedAt:null
    });
    await changeMeta({phase:'activity',activity:descriptor,roundId,questionId:null,closedAt:null}, base=>{
      if (base.week!==week) throw new Error('This session belongs to another week.');
      if (base.phase==='ended') throw new Error('Start a new lesson session before opening an activity.');
      if (base.phase==='activity') throw new Error('Another activity was opened before this one.');
    });
  }
  async function closeActivity(expectedKey) {
    const active=activityFromMeta();
    if (meta?.phase!=='activity' || !active) throw new Error('There is no open shared activity to close.');
    if (expectedKey && active.key!==expectedKey) throw new Error('The requested activity is no longer the active activity.');
    const roundId=meta.roundId, descriptor=meta.activity;
    const latestRoot=await get('meta');
    if (!latestRoot || Number(latestRoot.revision || 0)!==Number(meta.revision || 0)) {
      meta=latestRoot;renderHost();renderQuestion(true);
      throw new Error('This lesson changed in another instructor view. Refreshing before you try again.');
    }
    const roundMeta=await request(sessionPath('activityRounds/'+roundId+'/meta'),'GET',undefined,{'X-Firebase-ETag':'true'});
    if (roundMeta.data?.phase!=='closed') {
      const closing={...roundMeta.data,activityKey:active.key,week:active.week,widgetId:active.id,scored:active.scored,
        phase:'closed',openedAt:roundMeta.data?.openedAt || serverTime(),closedAt:serverTime()};
      await request(sessionPath('activityRounds/'+roundId+'/meta'),'PUT',closing,roundMeta.etag ? {'if-match':roundMeta.etag} : {});
    }
    await changeMeta({phase:'waiting',activity:descriptor}, base=>{
      if (base.phase!=='activity' || base.roundId!==roundId || base.activity?.key!==active.key)
        throw new Error('The active activity changed before it could be closed.');
    });
  }
  async function endLesson() {
    if (meta?.phase==='activity') await closeActivity(meta.activity?.key);
    if (meta?.phase==='open') await closeQuestion();
    if (meta?.phase==='closed' || meta?.phase==='revealed') await ensureSnapshot();
    if (meta?.phase!=='ended') await changeMeta({phase:'ended'});
    save(hostKey,'');
  }
  async function action(fn) {
    if(busy)return;generation++;busy=true;renderHost();
    try { await fn(); offline=false; status(meta?.phase==='ended' ? 'Session ended.' : 'Connected · session '+code); }
    catch(error){offline=true;status(error.message,true);}
    finally {busy=false;renderHost();renderQuestion(true);}
  }
  async function submit() {
    if(busy || choice===null || meta?.phase!=='open' || offline)return;
    const round=meta.roundId, qid=meta.questionId, value=choice; busy=true;$('poll-submit').disabled=true;
    try {
      const latest=await get('meta');
      if(latest?.phase!=='open' || latest.roundId!==round || latest.questionId!==qid)throw new Error('Voting has closed or the next question has started. This choice was not submitted.');
      const orderKey='ie301-vote-order:'+code+':'+round;
      const order=(Number(read(orderKey))||0)+1;save(orderKey,String(order));
      await put('rounds/'+round+'/answers/'+device+'/'+uuid(),{choice:value,at:serverTime(),order});
      save('ie301-vote:'+code+':'+round,String(value)); savedChoice=value;
      if($('poll-feedback'))$('poll-feedback').textContent='Answer recorded. You may change it until voting closes.';
      status('Connected · session '+code);
    } catch(error) {status(error.message,true);if($('poll-feedback'))$('poll-feedback').textContent='Not confirmed. Check the connection before retrying.';}
    finally {busy=false;if($('poll-submit'))$('poll-submit').disabled=offline || choice===null;}
  }
  async function refresh() {
    if(!code || !ready || busy)return;
    const token=generation, session=code;
    try {
      const incoming=await get('meta');
      if(token!==generation || session!==code || busy)return;
      if(!incoming || incoming.version!==1 || !MODELING.weeks.includes(incoming.week))throw new Error('This session code was not found. Check the code with your instructor.');
      if(isHost && incoming.week!==week)throw new Error('The saved session belongs to another week.');
      if(incoming.questionId && !MODELING.get(incoming.questionId))throw new Error('This question is unavailable. Reload after your instructor checks the course version.');
      if(incoming.phase==='activity' && !activityFromMeta(incoming))throw new Error('The active lesson activity is unavailable. Ask your instructor to reopen it.');
      let nextVotes={},nextSnapshot=null;
      if(isHost && incoming.phase==='open')nextVotes=await get('rounds/'+incoming.roundId+'/answers') || {};
      if(incoming.phase==='revealed')nextSnapshot=await get('rounds/'+incoming.roundId+'/snapshot');
      if(token!==generation || session!==code || busy)return;
      if(meta && (incoming.revision||0)<(meta.revision||0))return;
      if(isHost && !hostRestored) {
        if(!selectionPinned && incoming.questionId){selected=incoming.questionId;$('poll-select').value=selected;}
        hostRestored=true;
      }
      const hadSnapshot=!!snapshot;meta=incoming;votes=nextVotes;snapshot=nextSnapshot;offline=false;
      status('Connected · session '+code+' · Week '+Number(meta.week.slice(4)));
      renderHost();renderQuestion(!hadSnapshot && !!snapshot);
      if($('poll-submit'))$('poll-submit').disabled=choice===null;
    } catch(error){offline=true;status(error.message+' Retrying…',true);renderHost();if($('poll-submit'))$('poll-submit').disabled=true;}
  }
  async function handleLessonCommand(data) {
    const requestId=data?.requestId;
    if (busy) { commandResult(requestId,false,'The lesson controller is busy. Please wait for the current action to finish.'); return; }
    if (offline) { commandResult(requestId,false,'The lesson controller is offline. Reconnect before trying again.'); return; }
    const command=data?.command;
    generation++;
    busy=true;renderHost();postLessonState();
    try {
      if (command==='start') {
        if (code && meta && meta.phase!=='ended') throw new Error('This lesson session has already started.');
        await startSession();
      } else if (command==='open-activity') {
        if (!data.activityKey) throw new Error('Choose an activity before opening it.');
        await openActivity(data.activityKey);
      } else if (command==='quiz') {
        // The end-of-lesson quiz runs in its own session. The lesson only
        // carries its code so phones already on this page can hop across.
        const value=typeof data.value==='string' ? data.value.toUpperCase().replace(/[^A-Z0-9]/g,'') : '';
        await changeMeta({quizCode: /^[A-Z0-9]{4,8}$/.test(value) ? value : null});
      } else if (command==='close-activity') {
        await closeActivity(data.activityKey);
      } else if (command==='end') {
        await endLesson();
      } else throw new Error('That lesson command is not recognized.');
      offline=false;
      const message=command==='end' ? 'Lesson ended.' : command==='close-activity' ? 'Activity closed.' : command==='open-activity' ? 'Activity opened.' : 'Lesson session started.';
      status(message);commandResult(requestId,true,message);
    } catch (error) {
      const message=error?.message || 'The lesson command could not be completed.';
      status(message,true);commandResult(requestId,false,message);
    } finally {
      busy=false;renderHost();renderQuestion(true);postLessonState();
    }
  }
  function schedule() {clearTimeout(timer);timer=setTimeout(async()=>{await refresh();schedule();},2000);}

  const practiceTopics = {
    week01:'Convexity, concavity and NLP foundations', week02:'One-variable NLP', week03:'Multivariable NLP',
    week04:'KKT conditions', week05:'Quadratic programming',
    week07:'DP: state and recursion', week08:'DP: resource allocation', week09:'Probabilistic DP',
    week10:'Probability review', week11:'DTMC: states and transitions',
    week13:'DTMC: long-run and first passage', week14:'Continuous-time Markov chains'
  };
  const practiceCache=new Map();
  let practiceStorageOK=true;
  function practiceRecord(q) {
    if(practiceCache.has(q.id))return practiceCache.get(q.id);
    let record={choice:null,revealed:false};
    try {
      const value=JSON.parse(localStorage.getItem('ie301-practice-v2:'+q.id) || 'null');
      if(value && Number.isInteger(value.choice) && value.choice>=0 && value.choice<=q.options.length)
        record={choice:value.choice,revealed:value.revealed===true};
    } catch {practiceStorageOK=false;}
    practiceCache.set(q.id,record);return record;
  }
  let practiceBank;
  const practiceURL = q => 'polls.html?'+(isClassPreview?'class=1&':'')+'week='+q.week+'&q='+encodeURIComponent(q.id);
  const reviewedCount = w => practiceBank.forWeek(w).filter(q=>practiceRecord(q).revealed).length;
  function setupPractice() {
    practiceBank=isClassPreview ? MODELING : PRECLASS;
    if(!practiceBank.get(selected) || practiceBank.get(selected).week!==week)selected=practiceBank.forWeek(week)[0].id;
    document.body.classList.add('poll-practice');
    document.querySelector('.learning-header h1').textContent=isClassPreview?'IE301 · Classroom checkpoint preview':'IE301 · Pre-class thinking warm-up';
    document.title=isClassPreview?'IE301 · Classroom checkpoint preview':'IE301 · Pre-class thinking warm-up';
    $('poll-connection').hidden=true;
    const purpose='These questions help you start thinking about the ideas we will explore in class. Choose the answer that makes sense to you, then read the explanations to see the reasoning behind each option.';
    if(!MODELING.weeks.includes(params.get('week'))) {
      const releases=window.IE301_RELEASES;
      // Warm-ups open a week before their lecture (release-gate.js).
      const available=w=>!releases || releases.isBypass() || (isClassPreview ? releases.isOpen(w) : releases.isWarmupOpen(w));
      const libraryIntro=isClassPreview
        ? '<div class="learning-eyebrow">Instructor preview</div><h2>Choose a week</h2><p class="learning-context">Review the classroom checkpoints for a week.</p>'
        : '<div class="learning-eyebrow">Self-study</div><h2>Choose a week</h2><p class="learning-context">'+purpose+'</p>';
      $('poll-controls').innerHTML=libraryIntro+
        [['Nonlinear programming',practiceBank.weeks.slice(0,5)],['Dynamic programming',practiceBank.weeks.slice(5,8)],['Probability & Markov chains',practiceBank.weeks.slice(8)]].map(([family,weeks])=>[family,weeks.filter(available)]).filter(([,weeks])=>weeks.length).map(([family,weeks])=>
          `<section class="practice-family"><h3>${escape(family)}</h3><div class="practice-week-grid">${weeks.map(w=>{const first=practiceBank.forWeek(w)[0],count=practiceBank.forWeek(w).length;return `<a class="practice-week" href="${practiceURL(first).replace(/&q=.*$/,'')}"><span class="learning-eyebrow">Week ${Number(w.slice(4))}</span><strong>${escape(practiceTopics[w])}</strong><span class="learning-muted">${count} questions${reviewedCount(w)?' · '+reviewedCount(w)+' reviewed':''}</span><span class="practice-week-arrow" aria-hidden="true">→</span></a>`}).join('')}</div></section>`).join('');
      return;
    }
    const all=practiceBank.forWeek(week);
    const starting=all.filter(q=>!q.challenge), challenges=all.filter(q=>q.challenge);
    const practiceTrack=(label,description,items,extraClass='')=>items.length?`<section class="practice-track ${extraClass}"><div class="practice-track-heading"><strong>${label}</strong><span>${description}</span></div><nav class="practice-steps" aria-label="${label}">${items.map(q=>{const i=all.findIndex(item=>item.id===q.id);return `<a data-practice-question="${q.id}" href="${practiceURL(q)}" ${q.id===selected?'aria-current="page"':''}><span class="practice-step-number">${i+1}</span><span class="practice-step-title">${escape(q.title)}${q.stretch?'<small>Stretch</small>':''}</span><span class="practice-step-status" aria-label="${practiceRecord(q).revealed?'Explanation reviewed':''}">${practiceRecord(q).revealed?'✓':''}</span></a>`}).join('')}</nav></section>`:'';
    $('poll-controls').innerHTML=`<div class="learning-eyebrow">Week ${Number(week.slice(4))}</div><h2>${escape(practiceTopics[week])}</h2>
      ${isClassPreview?'':`<p class="learning-context">${purpose}</p>`}
      ${practiceTrack(isClassPreview?'Classroom checkpoints':'Start here',isClassPreview?'Instructor questions':'Three short reasoning questions',starting)}
      ${practiceTrack('More questions (optional)','Three more reasoning questions',challenges,'challenge-track')}`;
    const navigation=document.createElement('nav');navigation.id='practice-navigation';navigation.setAttribute('aria-label','Previous and next question');
    $('poll-app').appendChild(navigation);
    renderPractice();
  }
  function renderPractice() {
    const all=practiceBank.forWeek(week), q=practiceBank.get(selected), index=all.findIndex(x=>x.id===selected);
    const starting=all.filter(item=>!item.challenge), challenges=all.filter(item=>item.challenge);
    const record=practiceRecord(q);choice=null;
    $('poll-question').hidden=false;$('poll-results').hidden=true;
    $('poll-question').innerHTML=questionHTML(q,true,true,practiceBank)+'<button id="poll-submit" class="primary" disabled>Compare reasoning</button>';
    const nextLabel=!isClassPreview && index===2?'Try more questions →':'Next question →';
    $('practice-navigation').innerHTML=`<p id="practice-progress" class="learning-muted" role="status"></p><div class="practice-paging">${index>0?`<a class="practice-page-link" rel="prev" href="${practiceURL(all[index-1])}">← Previous question</a>`:'<span></span>'}${index<all.length-1?`<a class="practice-page-link practice-next" rel="next" href="${practiceURL(all[index+1])}">${nextLabel}</a>`:`<a class="practice-page-link practice-next" href="${week}.html">Back to Week ${Number(week.slice(4))} →</a>`}</div>`;
    const updateProgress=()=>{
      // Count reviewed explanations, not correct answers or independent mastery.
      const storage=practiceStorageOK?'saved in this browser':'browser storage unavailable';
      if(isClassPreview)$('practice-progress').textContent=reviewedCount(week)+' of '+all.length+' explanations reviewed · '+storage;
      else {
        const startingReviewed=starting.filter(item=>practiceRecord(item).revealed).length;
        const challengeReviewed=challenges.filter(item=>practiceRecord(item).revealed).length;
        $('practice-progress').textContent='Starting questions '+startingReviewed+' of '+starting.length+' · Extra questions '+challengeReviewed+' of '+challenges.length+' reviewed · '+storage;
      }
      const mark=document.querySelector(`[data-practice-question="${q.id}"] .practice-step-status`);
      mark.textContent=record.revealed?'✓':'';mark.setAttribute('aria-label',record.revealed?'Explanation reviewed':'');
    };
    const persist=()=>{try{localStorage.setItem('ie301-practice-v2:'+q.id,JSON.stringify(record));}catch{practiceStorageOK=false;}updateProgress();};
    document.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{
      choose(Number(b.dataset.choice));record.choice=choice;record.revealed=false;
      $('poll-results').hidden=true;persist();
    });
    $('poll-submit').onclick=()=>{
      record.revealed=true;persist();showResults(q,null,!isClassPreview);
      // Anonymous self-study counts (assets/usage.js) listen for this. The class
      // preview is the instructor's own screen, so it never raises it.
      if(!isClassPreview)document.dispatchEvent(new CustomEvent('ie301:practice-answer',
        {detail:{id:q.id,week:q.week,choice:record.choice,right:record.choice===q.answer}}));
    };
    if(record.choice!==null)choose(record.choice);
    if(record.revealed)showResults(q,null,!isClassPreview);
    updateProgress();
  }
  // Key events inside the iframe do not bubble to the lecture deck.
  window.addEventListener('keydown',event=>{
    if(!isHost || params.get('deck')!=='1' || parent===window) return;
    if(event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if(event.target.isContentEditable || /INPUT|TEXTAREA|SELECT/.test(event.target.tagName)) return;
    if(event.key==='ArrowLeft' || event.key==='PageUp') {
      event.preventDefault();
      parent.postMessage({type:'ie301-poll-back'}, '*');
    }
  });
  window.addEventListener('message',event=>{
    if (deckHost && event.source===parent && event.data?.type==='ie301-lesson-sync') {
      postLessonState();
      return;
    }
    if (deckHost && event.source===parent && event.data?.type==='ie301-lesson-command') {
      handleLessonCommand(event.data);
      return;
    }
    if(isHost && event.source===parent && event.data?.type==='ie301-poll-return') {
      if(meta && meta.phase!=='ended' && !offline) $('poll-wait').click();
      else parent.postMessage({type:'ie301-poll-continue'}, '*');
      return;
    }
    if(!isHost || event.source!==parent || event.data?.type!=='ie301-poll-select')return;
    const q=MODELING.get(event.data.id);if(!q || q.week!==week)return;
    if(meta?.phase==='open' && q.id!==meta.questionId){status('Close the current vote before opening another checkpoint.');return;}
    selected=q.id;selectionPinned=true;if($('poll-select'))$('poll-select').value=selected;
    // The instructor opens voting explicitly; entering a slide never starts a timer.
    if(meta && ['closed','revealed'].includes(meta.phase) && meta.questionId!==selected)action(()=>changeMeta({phase:'waiting'}));
    else renderQuestion(true);
  });
  if(isHost) {
    setupHost();const cached=read(hostKey);
    if(cached && /^[A-Z0-9]{4,8}$/.test(cached)){code=cached;ready=true;refresh();}
    else status(DB ? 'Ready to start this week’s lesson.' : 'Live voting is not configured. Offline practice is available.',!DB);
  } else if(code) {
    document.body.classList.add('poll-live');
    document.title='IE301 · Class activities';
    document.querySelector('.learning-header h1').textContent='IE301 · Class activities';
    $('poll-controls').innerHTML='<p>Keep this page open. To switch lessons, scan the QR on your instructor’s screen.</p>';
    ready=true;status('Joining session '+code+'…');refresh();
  } else setupPractice();
  schedule();
  window.addEventListener('online',()=>refresh());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  window.POLL_TEST = {aggregate}; // Pure aggregation also used by the regression checks.
})();
