'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '../..');
const state = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme-state.cjs'));
const cli = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/programme.cjs'));
const { pageFixture } = require('./support/programme-page-fixture.cjs');
const { renderScaleFixture } = require('./support/programme-render-scale.cjs');
const SHA = 'a'.repeat(40), START = Date.parse('2026-11-09T00:00:00Z');
const STORY = '<!-- toolkit-closing kind=story -->', FACTS = '<!-- toolkit-closing kind=facts -->';
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'closing-comments-'));
test.after(()=>fs.rmSync(scratch,{recursive:true,force:true}));

function fixture(seed = true) {
  const f = pageFixture(state);
  let time = START;
  const now = () => new Date(time).toISOString();
  f.store.now = now;
  f.github.clock = START;
  const pass = (refresh = true, budget = undefined) => new state.Reconciler({ binding:f.binding, store:f.store,
    writer:refresh ? state.refreshWriter(f.parent()) : f.writer, refreshFacts:refresh, now, toolkitVersion:'3.58.0',
    reader:new state.ProgrammeGraphReader({transport:f.github,repository:f.binding.repository}),
    mutator:new state.GitHubMutator({transport:f.github,repository:f.binding.repository}), pass:budget });
  const run = () => pass().run({apply:true});
  const close = (kind, number, options = {}) => {
    if (kind === 'pr') {
      f.github.addPr(number,{head:SHA,state:'CLOSED',merged:options.merged !== false,mergedAt:options.merged === false ? null:now(),body:'Refs #12'});
      Object.assign(f.github.prs.get(number), {closedAt:now(),updated_at:now(), ...options});
    } else Object.assign(f.github.addIssue(number,{state:'closed'}),{state_reason:'completed',closed_at:now(),updated_at:now(),...options});
  };
  const command = (kind, number, body, extra = []) => {
    const file = path.join(scratch,'story.txt'); fs.writeFileSync(file,body);
    const sink = {write() {}};
    return cli.main(['closing-comment',`--${kind}`,String(number),'--body-file',file,...extra],
      {transport:f.github,originUrl:'https://github.com/example.test/app.git',repoRoot:ROOT,stdout:sink,now});
  };
  if (seed) run();
  time += 3600000; f.github.clock = time;
  return {...f,pass,run,close,command,now,advance:hours => {time+=hours*3600000; f.github.clock=time;},
    gaps:() => (f.parent().attention || []).filter(e=>e.code==='CLOSING_COMMENT_MISSING' && ['new','acknowledged'].includes(e.state)),
    facts:() => [...f.github.comments.values()].filter(e=>e.body.includes(FACTS))};
}

test('A2-2: first sweep flags three kinds without posts; stories resolve; repeat writes nothing',()=>{
  const f=fixture(); f.close('pr',20); f.close('pr',21,{merged:false}); f.close('issue',22);
  f.run(); assert.equal(f.gaps().length,3); assert.equal(f.facts().length,0);
  for(const [kind,n] of [['pr',20],['pr',21],['issue',22]]) f.command(kind,n,'Shipped the change. Refs #12');
  f.run(); assert.equal(f.gaps().length,0);
  const before=[f.github.commits,f.github.mutations()]; f.run(); assert.deepEqual([f.github.commits,f.github.mutations()],before);
});
test('A2-2 A2-10: after 24 hours facts stay waiting; a later story resolves without editing facts',()=>{
  const f=fixture(); f.close('pr',20); f.close('pr',21,{merged:false}); f.close('issue',22); f.run();
  f.advance(24); f.github.calls=[]; const report=f.run(); assert.equal(f.facts().length,3); assert.equal(f.gaps().length,3);
  // GitHub writes to the governed repository; the state store's own commits are state writes.
  const store=`repos/${f.github.storeRepository.toLowerCase()}/`;
  assert.equal(report.writes.github,f.github.calls.filter(c=>['POST','PATCH'].includes(c.method) && c.path!=='graphql' && !c.path.includes('/contents/') && !c.path.toLowerCase().startsWith(store)).length);
  assert.match(f.facts().find(c=>c.issue===20).body,/aaaaaaa.*[\s\S]*not recorded/i);
  assert.match(f.facts().find(c=>c.issue===21).body,/reason not recorded/);
  assert.match(f.facts().find(c=>c.issue===22).body,/completed/);
  const bodies=f.facts().map(c=>c.body); const before=[f.github.commits,f.github.mutations()];
  f.run(); assert.equal(f.facts().length,3); assert.deepEqual([f.github.commits,f.github.mutations()],before);
  f.command('pr',20,'The story. Refs #12'); f.run(); assert.equal(f.gaps().length,2); assert.deepEqual(f.facts().map(c=>c.body),bodies);
});
test('A2-9: close words and fake tokens are refused; Refs and host footer work',()=>{
  const f=fixture(); f.close('pr',20);
  for(const body of ['Closes #421','Fixes example.test/other#3','Resolves https://github.com/example.test/app/issues/3','ghp_'+'x'.repeat(36)])
    assert.throws(()=>f.command('pr',20,body),e=>['CLOSING_REFERENCE','SECRET_REFUSED'].includes(e.code));
  f.command('pr',20,'Refs #421\n\nHost footer.');
  assert.equal(f.github.commentsOf(20).filter(c=>c.body.includes(STORY)).length,1);
});
test('command matrix: closed only, duplicate guard, force, dry run, no programme writes',()=>{
  const f=fixture(); f.github.addIssue(25); const commits=f.github.commits;
  assert.throws(()=>f.command('issue',25,'Story.'),{code:'ITEM_OPEN'});
  f.close('issue',25); f.command('issue',25,'Story.',['--dry-run']); assert.equal(f.github.commentsOf(25).length,0);
  f.command('issue',25,'Story.'); assert.throws(()=>f.command('issue',25,'Story.'),{code:'ALREADY_COMMENTED'});
  f.command('issue',25,'Another story.',['--force-another']); assert.equal(f.github.commentsOf(25).length,2);
  assert.equal(f.github.commits,commits);
});
test('marker timing and author: unmarked and pre-close comments do not count',()=>{
  const f=fixture(); f.close('issue',20);
  f.github.addComment(20,{body:STORY,createdAt:'2026-11-08T00:00:00Z'});
  f.github.addComment(20,{body:'Owner explained the close.'}); f.run(); assert.equal(f.gaps().length,1);
  f.github.addComment(20,{body:STORY+'\nHost footer.',login:'another-agent'}); f.run(); assert.equal(f.gaps().length,0);
});
test('A2-11: 25 due gaps post twenty then five; intents precede each post',()=>{
  const f=fixture(); for(let n=100;n<125;n++) f.close('issue',n); f.run(); f.advance(24);
  f.github.intercept(call=>{if(call.method==='POST' && /issues\/\d+\/comments$/.test(call.path) && call.body.body.includes(FACTS)) {
    const n=Number(/issues\/(\d+)/.exec(call.path)[1]);
    assert.ok(f.parent().pending_effects.some(e=>e.kind==='post_closing_backstop' && e.target.issue===n && e.state==='IN_FLIGHT'));
  }});
  f.run(); assert.equal(f.facts().length,20); f.run(); assert.equal(f.facts().length,25); assert.equal(f.gaps().length,25);
});
test('no flood: 520 old PRs and 300 old issues seed; new close gives one finding',()=>{
  const f=fixture(false); for(let n=100;n<620;n++) f.close('pr',n,{mergedAt:'2026-11-01T00:00:00Z',closedAt:'2026-11-01T00:00:00Z',updated_at:'2026-11-01T00:00:00Z'});
  for(let n=700;n<1000;n++) f.close('issue',n,{closed_at:'2026-11-01T00:00:00Z',updated_at:'2026-11-01T00:00:00Z'});
  f.run(); assert.equal(f.gaps().length,0); assert.ok(f.parent().private.graph_issue_watermark);
  f.advance(1); f.close('issue',1001); f.run(); assert.equal(f.gaps().length,1);
});
test('scale: 150 closes and 151 comments page within cap, persist unread and continue',()=>{
  const f=fixture(); for(let n=100;n<250;n++) f.close('pr',n);
  for(let i=0;i<150;i++) f.github.addComment(100,{body:'Conversation.'});
  f.github.addComment(100,{body:STORY});
  const plan=f.pass().plan(); assert.ok(plan.observed.closing.incomplete.length>0); assert.ok(plan.observed.closing.requests<=60);
  f.pass().apply(plan); assert.ok(f.gaps().length<149);
  for(let i=0;i<4;i++) f.run(); assert.equal(f.gaps().length,149); assert.ok(!f.gaps().some(e=>e.issue===100));
});
test('unread gaps never resolve; ordinary reconcile holds closing findings',()=>{
  const f=fixture(); f.close('issue',20); f.run(); const before=f.gaps()[0]; assert.ok(before);
  f.pass(false).run({apply:true}); assert.deepEqual(f.gaps()[0],before);
  f.github.intercept(call=>/issues\/20\/comments/.test(call.path) ? {status:503,json:{}} : null);
  f.run(); assert.deepEqual(f.gaps()[0],before);
});
test('shared time budget stops in closing with PASS_STOPPED and no false resolution',()=>{
  const f=fixture(); f.close('pr',20); let clock=0;
  const pass=new state.RefreshBudget({nowMs:()=>clock,budgetMs:600000});
  f.github.intercept(call=>{if(/issues\/20\/comments/.test(call.path)) clock=600001;});
  const result=f.pass(true,pass).run({apply:true});
  assert.ok(result.findings.some(e=>e.code==='PASS_STOPPED' && e.diagnostics.phase==='closing'));
});
test('crash after post before state settlement: retry reads marker and never posts twice',()=>{
  const f=fixture(); f.close('issue',20); f.run(); f.advance(24); let posted=false;
  f.github.intercept(call=>{
    if(call.method==='POST' && call.body?.body?.includes(FACTS)) posted=true;
    if(posted && call.method==='PUT' && /parent-12\.json/.test(call.path)) throw new state.ProgrammeError('STALE_WRITER','Crash fixture.');
  });
  assert.throws(()=>f.run()); assert.equal(f.facts().length,1); f.github.hooks=[]; f.run(); assert.equal(f.facts().length,1);
  assert.ok(!f.parent().pending_effects.some(e=>e.kind==='post_closing_backstop'));
});
test('bots and generated timing branches are excluded from findings and backstops',()=>{
  const f=fixture(); f.close('pr',20,{author:'dependabot[bot]'}); f.close('pr',21,{branch:'toolkit/shard-timings-test'}); f.close('pr',22,{author:'github-actions[bot]'});
  f.run(); f.advance(24); f.run(); assert.equal(f.gaps().length,0); assert.equal(f.facts().length,0);
});
test('finding identity includes item kind; non-holder terminal updates remain refused',()=>{
  const entries=state.foldAttention([],{source:'reconcile',complete:true,now:new Date(START).toISOString(),seen:[
    {code:'CLOSING_COMMENT_MISSING',issue:812,kind:'pr'}, {code:'CLOSING_COMMENT_MISSING',issue:812,kind:'issue'}]});
  assert.equal(entries.length,2); assert.notEqual(entries[0].id,entries[1].id); assert.deepEqual(entries.map(e=>e.kind),['pr','issue']);
  assert.match(state.findingText(entries[0]),/PR #812/); assert.match(state.findingText(entries[1]),/issue #812/);
  const f=fixture(); const child=state.newChild({repository:f.binding.repository,outcome:{issue:20,class:'COMMITTED'}});
  assert.throws(()=>state.applyPatch('child',child,{lifecycle:'DONE'},{writer:{session:'other',prefix:'TEST-'},parentDoc:f.parent()}),{code:'ROLE_REFUSED'});
});
test('72 rows plus thirty closing gaps fit without archive or near-limit warning',t=>{
  const baseline=renderScaleFixture(state);
  assert.deepEqual(baseline.reconciler.run({apply:true}).holds,[]);
  const baseArchives=baseline.github.commentsOf(421).filter(c=>c.body.includes('programme-page-archive')).length;
  const f=renderScaleFixture(state);
  f.parent.attention=state.foldAttention(f.parent.attention,{source:'reconcile',complete:false,now:'2026-11-01T00:00:00Z',seen:
    Array.from({length:30},(_,i)=>({code:'CLOSING_COMMENT_MISSING',issue:3000+i,kind:'pr'}))});
  assert.equal(f.parent.attention.filter(e=>e.code==='CLOSING_COMMENT_MISSING').length,30);
  const projected=f.reconciler.projectBody(421,f.handWritten,state.renderParentBlockBody(f.parent,f.children,f.issues,state.boardFacts(f.parent,f.children,{now:f.now})),[],'3.58.0',null,state.renderCurrentBlockBody(f.parent,f.children,f.issues,f.now,null,state.boardFacts(f.parent,f.children,{now:f.now})));
  assert.ok(projected.body.length<57000);
  f.store.mutate('parent',421,{writer:state.refreshWriter(f.parent),change:doc=>({...doc,attention:f.parent.attention})});
  const plan=f.reconciler.plan();
  assert.ok(!plan.findings.some(e=>e.code==='BODY_NEAR_LIMIT'));
  assert.deepEqual(f.reconciler.apply(plan).holds,[]);
  assert.ok(f.github.issues.get(421).body.length<57000);
  const archives=f.github.commentsOf(421).filter(c=>c.body.includes('programme-page-archive')).length;
  assert.equal(archives,baseArchives,'the closing gaps alone create no archive overflow comment');
  assert.ok(!f.store.read('parent',421).doc.attention.some(e=>e.code==='BODY_NEAR_LIMIT'));
  t.diagnostic(`applied_size=${f.github.issues.get(421).body.length}; base_archives=${baseArchives}; closing_gap_archives=${archives-baseArchives}`);
});

test('closing schema, diagnostics and documentation route describe the new command',()=>{
  const Ajv=require('ajv/dist/2020');
  const validate=new Ajv({strict:false}).compile(JSON.parse(fs.readFileSync(path.join(ROOT,'repo/contracts/programme-state/parent-state-v1.schema.json'))));
  const parent=state.newParent({repository:'example.test/app',parentIssue:12});
  parent.attention=state.foldAttention([],{source:'reconcile',complete:true,now:new Date(START).toISOString(),seen:[{code:'CLOSING_COMMENT_MISSING',kind:'pr',issue:20}]});
  assert.equal(parent.attention.length,1); assert.equal(validate(parent),true,JSON.stringify(validate.errors)); assert.deepEqual(state.validateParent(parent),[]);
  delete parent.attention[0].kind; assert.equal(validate(parent),false); assert.ok(state.validateParent(parent).length);
  const doc=fs.readFileSync(path.join(ROOT,'skills/toolkit-playbooks/closing-comments.md'),'utf8');
  for (const phrase of ['closing-comment','stays subscribed','Refs','full SHAs','24 hours','20']) assert.ok(doc.includes(phrase),phrase);
  for(const rel of ['repo/docs/agent-playbooks/INDEX.md','skills/toolkit-playbooks/SKILL.md','skills/github-program-reconciler/SKILL.md','repo/contracts/claude-projects/web-controller-projects/reference/owner-asks.md'])
    assert.match(fs.readFileSync(path.join(ROOT,rel),'utf8'),/closing-comments\.md/);
});
test('merged facts use version at merge, linked issue state, verdicts and deleted branch',()=>{
  const f=fixture(); f.close('pr',20,{branch:'feature/complete'}); f.run(); f.advance(24);
  f.github.intercept(call=>{
    if (call.method==='GET' && call.path.endsWith(`version.json?ref=${SHA}`)) return {status:200,json:{content:Buffer.from('{"version":"3.58.0"}').toString('base64')}};
    if (call.path.endsWith('git/ref/heads/feature%2Fcomplete')) return {status:404,json:{}};
  });
  const owner=f.pass().closing;
  const body=owner.facts(owner.item('pr',20),new Map([[30,{doc:{pr:{number:20},review:{state:'PASSED'},uat:{state:'NOT_REQUIRED'}}}]]));
  assert.match(body,/aaaaaaa.*Version: 3.58.0.*Branch deleted: yes/); assert.match(body,/Refs #12: open/); assert.match(body,/Task 30: G2 PASSED; UAT NOT_REQUIRED/);
});
test('closed facts page events for the closer and issues name a closing PR',()=>{
  const f=fixture(); f.close('pr',20,{merged:false}); f.close('issue',21,{state_reason:'not_planned'});
  f.github.prs.get(20).events=[...Array.from({length:100},()=>({event:'labelled'})),{event:'closed',actor:{login:'fixture-closer'},created_at:f.now()}];
  f.github.issuePrLinks.set(21,{closing:[20]});
  f.run(); f.advance(24); f.run();
  assert.match(f.facts().find(c=>c.issue===20).body,/fixture-closer.*reason not recorded/);
  assert.match(f.facts().find(c=>c.issue===21).body,/not planned.*Closing PR: #20/);
});
test('comment paging continues across passes when one item exceeds the planning cap',()=>{
  const f=fixture(); f.close('pr',20);
  for(let n=0;n<6100;n++) f.github.addComment(20,{body:'Conversation.'});
  f.github.addComment(20,{body:STORY});
  const report=f.run(); assert.equal(report.closing.requests,60); assert.equal(report.closing.complete,false);
  assert.match(cli.formatReport(report),/Closing scan: INCOMPLETE.*1 item/);
  assert.equal(f.parent().private.closing_scan[0].page,61);
  f.run(); assert.equal(f.gaps().length,0); assert.deepEqual(f.parent().private.closing_scan,[]);
});
test('command refuses unauthenticated, foreign origins and ambiguous targets before posting',()=>{
  const f=fixture(); f.close('pr',20);
  assert.throws(()=>cli.main(['closing-comment','--pr','20','--body-file','unused'],{transport:f.github,repoRoot:ROOT,originUrl:'https://example.test/foreign/app.git'}),{code:'REPO_IDENTITY_MISMATCH'});
  for(const args of [['closing-comment','--pr','20','--issue','21','--body-file','unused'],['closing-comment','--pr','0','--body-file','unused']]) assert.throws(()=>cli.parseArgs(args),{code:'USAGE'});
  f.github.intercept(call=>call.path==='user' ? {status:401,json:{}}:null);
  assert.throws(()=>f.command('pr',20,'Story.'),{code:'GH_AUTH'});
  assert.equal(f.github.commentsOf(20).length,0);
});
test('a story racing the backstop pre-read prevents the facts post',()=>{
  const f=fixture(); f.close('issue',20); f.run(); f.advance(24);
  const pass=f.pass(), plan=pass.plan();
  f.github.addComment(20,{body:STORY}); pass.apply(plan); assert.equal(f.facts().length,0);
});
test('failed closed issue listing keeps its watermark and preserves its findings',()=>{
  const f=fixture(); f.close('issue',20); f.run(); const before=f.parent().private.graph_issue_watermark;
  f.advance(1); f.close('issue',21);
  f.github.intercept(call=>/issues\?state=closed/.test(call.path) ? {status:503,json:{}}:null);
  const report=f.run(); assert.equal(report.closing.complete,false); assert.equal(f.parent().private.graph_issue_watermark,before); assert.equal(f.gaps().length,1);
  f.github.hooks=[]; f.run(); assert.equal(f.gaps().length,2);
});

test('invalid saved cursors fail closed before any closing item request',()=>{
  const f=fixture();
  f.store.mutate('parent',12,{writer:f.writer,change:doc=>({...doc,private:{...doc.private,closing_scan:[{kind:'pr',number:'../other'}]}})});
  f.github.calls=[]; assert.throws(()=>f.run(),{code:'STATE_INVALID'});
  assert.ok(!f.github.calls.some(call=>/pulls\/\.\./.test(call.path)));
});
test('queue headroom expiry leaves the backstop unposted and records the shared closing stop',()=>{
  const f=fixture(); f.close('issue',20); f.run(); f.advance(24);
  let clock=0;
  const budget=new state.RefreshBudget({nowMs:()=>clock,budgetMs:600000});
  const pass=f.pass(true,budget), plan=pass.plan();
  f.github.intercept(call=>{if(call.method==='GET' && /issues\/20\/comments/.test(call.path)) clock=480001;});
  const result=pass.apply(plan); assert.equal(f.facts().length,0); assert.ok(result.holds.some(e=>e.code==='PASS_STOPPED'));
  assert.equal(budget.stopped.phase,'closing');
});
test('reusing a reconciler resets the comment cap for each new pass',()=>{
  const f=fixture(); for(let n=100;n<250;n++) f.close('pr',n);
  const pass=f.pass(); pass.run({apply:true}); assert.equal(f.gaps().length,60);
  pass.run({apply:true}); assert.equal(f.gaps().length,120);
  pass.run({apply:true}); assert.equal(f.gaps().length,150);
});

// #1546 row 65: a Toolkit refresh pull request the owner merged by hand has no closing agent, so nobody posted
// its landing notice or closing story (SQAG PRs 500, 511 and 576, automation PRs 501, 502 and 504, December
// 2026). The sweep posts both, in one comment, the first time it sees the merge.
const COPIES = 'toolkit/refresh-cloud-workflows', PROGRAMME_FILE = `toolkit/programme-update-${'b'.repeat(32)}`;
const COPIES_BODY = `This pull request brings this repository's Toolkit copies up to date.\n\nUAT: NOT_REQUIRED (Toolkit copies)\n\nToolkit commit: ${'c'.repeat(40)}`;
const UPDATE_BODY = 'This sets min_toolkit to 3.320.0 (now 3.316.0) in `.github/toolkit-programme.json`. Nothing else changes.';
const stories = (f, number) => f.github.commentsOf(number).filter(comment => comment.body.includes(STORY));
const changed = (f, number, names) => f.github.intercept(call => (call.method === 'GET' && call.path.includes(`/pulls/${number}/files`) ? { status: 200, json: names.map(filename => ({ filename })) } : null));

test('red-first (#1546 row 65): a refresh merged by hand gets its landing notice and closing story at the next sweep, once', () => {
  const f = fixture();
  f.close('pr', 20, { author: 'github-actions[bot]', branch: COPIES, body: COPIES_BODY }); changed(f, 20, ['.github/workflows/personal-data-guard.yml', '.github/workflows/plain-text.yml']);
  f.close('pr', 21, { branch: PROGRAMME_FILE, body: UPDATE_BODY }); changed(f, 21, ['.github/toolkit-programme.json']);
  f.run();
  for (const number of [20, 21]) assert.equal(stories(f, number).length, 1, `#${number}`);
  const [copies] = stories(f, 20), [update] = stories(f, 21);
  assert.match(copies.body, /^\*\*Landed example\.test\/app#20\b[^\n]*personal-data-guard\.yml, \.github\/workflows\/plain-text\.yml[^\n]*Toolkit commit ccccccc\b[^\n]*To undo it, revert that merge[^\n]*TOOLKIT_REF[^\n]*\*\*\n/, 'the landing notice leads');
  assert.match(copies.body, /Merged commit: aaaaaaa\./);
  assert.match(copies.body, /UAT: NOT_REQUIRED\./);
  assert.match(update.body, /^\*\*Landed example\.test\/app#21\b[^\n]*programme file[^\n]*min_toolkit 3\.320\.0[^\n]*To undo it, revert that merge[^\n]*\*\*\n/);
  assert.equal(f.gaps().length, 0, 'nothing is left for the controller');
  assert.equal(f.facts().length, 0);
  // Read back on the next pass, then never touched again.
  f.run(); assert.deepEqual(f.parent().private.closing_scan, []);
  f.advance(48); f.run(); const before = [f.github.commits, f.github.mutations()];
  f.run(); assert.deepEqual([f.github.commits, f.github.mutations()], before);
  assert.deepEqual([stories(f, 20).length, stories(f, 21).length, f.facts().length, f.gaps().length], [1, 1, 0, 0]);
});
test('red-first (#1546 row 65): the first sweep covers the refreshes merged in the week before it, and nothing older', () => {
  const f = fixture(false);
  const at = days => new Date(START - days * 86400000).toISOString();
  const merged = (number, days, options) => f.close('pr', number, { mergedAt: at(days), closedAt: at(days), updated_at: at(days), ...options });
  merged(20, 1, { branch: COPIES, body: COPIES_BODY }); merged(21, 2, { author: 'github-actions[bot]', branch: PROGRAMME_FILE, body: UPDATE_BODY });
  merged(22, 30, { branch: COPIES, body: COPIES_BODY }); merged(23, 1, { branch: 'feature/mine' });
  f.close('pr', 24, { merged: false, closedAt: at(1), updated_at: at(1), branch: COPIES });
  for (const number of [20, 21, 22]) changed(f, number, ['.github/toolkit-programme.json']);
  f.run(); f.run();
  assert.deepEqual([20, 21, 22, 23, 24].map(number => stories(f, number).length), [1, 1, 0, 0, 0]);
  assert.equal(f.gaps().length, 0);
});
test('a story someone wrote stands; a refresh nobody merged and another repository\'s branch get no landing story', () => {
  const f = fixture();
  f.close('pr', 20, { branch: COPIES, body: COPIES_BODY }); f.command('pr', 20, 'The controller landed it. Refs #12');
  f.close('pr', 21, { merged: false, branch: COPIES }); f.close('pr', 22, { merged: false, branch: PROGRAMME_FILE });
  f.close('pr', 23, { branch: COPIES, headRepository: 'someone.test/app' }); f.close('pr', 24, { branch: `${PROGRAMME_FILE}b` });
  f.run();
  assert.deepEqual([20, 21, 22, 23, 24].map(number => stories(f, number).length), [1, 0, 0, 0, 0]);
  assert.deepEqual(f.gaps().map(entry => entry.issue).sort(), [21, 23, 24], 'those stay with the closing agent; a programme file update nobody merged asks nothing');
});
test('a landing story that could not be posted is tried again, and a second failed pass names it for the controller', () => {
  const f = fixture(); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY });
  let refuse = true;
  f.github.intercept(call => (refuse && /pulls\/20\/files/.test(call.path) ? { status: 503, json: {} } : null));
  const report = f.run(); assert.equal(stories(f, 20).length, 0); assert.match(report.closing.errors.join(' '), /pr #20/);
  f.run(); assert.equal(f.gaps().length, 1);
  refuse = false; changed(f, 20, ['.github/workflows/plain-text.yml']);
  f.run(); assert.equal(stories(f, 20).length, 1);
  f.run(); assert.equal(f.gaps().length, 0); assert.equal(stories(f, 20).length, 1);
});
// #1546 row 195: only a refresh whose landing post already failed once is the controller's. Each of these was carried in
// from an earlier pass for another reason, so its first post is still ahead and nothing is missing yet.
test('red-first (#1546 row 195): a refresh whose post waited for the 20-post cap is not named when its post comes', () => {
  const f = fixture();
  const numbers = Array.from({ length: 25 }, (_, i) => 100 + i);
  for (const number of numbers) { f.close('pr', number, { branch: COPIES, body: COPIES_BODY }); changed(f, number, ['.github/workflows/plain-text.yml']); }
  const posted = () => numbers.filter(number => stories(f, number).length === 1).length;
  f.run(); assert.deepEqual([posted(), f.gaps().length], [20, 0]);
  f.run(); assert.deepEqual([posted(), f.gaps().map(entry => entry.issue)], [25, []]);
  f.run(); assert.deepEqual([posted(), f.gaps().length, f.parent().private.closing_scan], [25, 0, []]);
});
test('red-first (#1546 row 195): a refresh closed unmerged, named, then merged by hand is not named again when its landing post comes', () => {
  const f = fixture(); f.close('pr', 20, { merged: false, branch: COPIES, body: COPIES_BODY });
  f.run(); assert.deepEqual(f.gaps().map(entry => entry.issue), [20], 'the unmerged close asks for its story');
  f.advance(1); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY }); changed(f, 20, ['.github/workflows/plain-text.yml']);
  f.run(); assert.deepEqual([stories(f, 20).length, f.gaps()], [1, []]);
});
test('red-first (#1546 row 195): a refresh whose comments took two passes to read is not named when its landing post comes', () => {
  const f = fixture(); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY }); changed(f, 20, ['.github/workflows/plain-text.yml']);
  for (let n = 0; n < 6100; n += 1) f.github.addComment(20, { body: 'Conversation.' });
  f.run(); assert.deepEqual([stories(f, 20).length, f.parent().private.closing_scan[0].page], [0, 61], 'not read to the end yet');
  f.run(); assert.deepEqual(f.gaps(), []);
});
test('red-first (#1546 row 195): a refresh whose post waited for the comment read cap is not named when its post comes', () => {
  // Three pages of comments each: planning reads 60 pages, then ten posts read the other 60 the pass may.
  const f = fixture(), numbers = Array.from({ length: 20 }, (_, i) => 100 + i);
  for (const number of numbers) {
    f.close('pr', number, { branch: COPIES, body: COPIES_BODY }); changed(f, number, ['.github/workflows/plain-text.yml']);
    for (let n = 0; n < 250; n += 1) f.github.addComment(number, { body: 'Conversation.' });
  }
  const posted = () => numbers.filter(number => stories(f, number).length === 1).length;
  f.run(); assert.deepEqual([posted(), f.gaps().length], [10, 0]);
  for (let pass = 0; pass < 4; pass += 1) { f.run(); assert.deepEqual(f.gaps(), [], `pass ${pass + 2}`); }
  assert.equal(posted(), 20);
});
test('a landing post GitHub refused is named on the next pass, and stays named while a later pass puts it off', () => {
  const f = fixture(); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY }); changed(f, 20, ['.github/workflows/plain-text.yml']);
  f.github.intercept(call => (call.method === 'POST' && /issues\/20\/comments$/.test(call.path) ? { status: 502, json: {} } : null));
  f.run(); assert.deepEqual([stories(f, 20).length, f.gaps().length], [0, 0]);
  f.run(); assert.deepEqual([stories(f, 20).length, f.gaps().map(entry => entry.issue)], [0, [20]]);
  let clock = 0;
  const late = f.pass(true, new state.RefreshBudget({ nowMs: () => clock, budgetMs: 600000 })), plan = late.plan();
  clock = 480001; late.apply(plan);
  f.run(); assert.deepEqual(f.gaps().map(entry => entry.issue), [20]);
});
// #1546 row 196: a merged file name is the repository's own text, so in the notice it may not notify anyone or hide the rest.
test('red-first (#1546 row 196): file names in the landing story notify nobody and hide nothing', () => {
  const f = fixture(); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY });
  changed(f, 20, ['packages/@fixture-org/tool.yml', '<!-- .yml', '<!-- toolkit-closing kind=facts -->', 'two\nlines.yml']);
  f.run();
  const [{ body }] = stories(f, 20);
  assert.ok(!body.includes('@'), body);
  assert.deepEqual(body.match(/<!--[^\n]*/g), [STORY], 'only the story marker is a comment');
  assert.match(body.split('\n')[0], /^\*\*Landed [^\n]*packages\/\(at\)fixture-org\/tool\.yml, < !-- \.yml, [^\n]*two lines\.yml\)[^\n]*TOOLKIT_REF variable\.\*\*$/);
});
test('facts already posted never stand in for the landing story, and a crash after the post never posts twice', () => {
  const f = fixture(); f.close('pr', 20, { branch: COPIES, body: COPIES_BODY }); changed(f, 20, ['.github/workflows/plain-text.yml']);
  f.github.addComment(20, { body: `Closing facts only.\n\n${FACTS}` });
  let posted = false;
  f.github.intercept(call => {
    if (call.method === 'POST' && call.body?.body?.includes(STORY)) posted = true;
    if (posted && call.method === 'PUT' && /parent-12\.json/.test(call.path)) throw new state.ProgrammeError('STALE_WRITER', 'Crash fixture.');
    return null;
  });
  assert.throws(() => f.run()); assert.equal(stories(f, 20).length, 1);
  f.github.hooks = []; f.run(); f.run();
  assert.equal(stories(f, 20).length, 1); assert.equal(f.parent().pending_effects.length, 0);
});
test('the branches that get a landing story are the ones Toolkit opens its refreshes from', () => {
  const { refreshOf } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/closing-comments.cjs'));
  const { AUTOMATION_BRANCHES } = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/landing-route.cjs'));
  assert.equal(refreshOf(require(path.join(ROOT, 'repo/scripts/toolkit-cloud-workflows-refresh.cjs')).BRANCH), 'copies');
  assert.ok(AUTOMATION_BRANCHES.some(pattern => pattern.test(PROGRAMME_FILE)), 'the landing route knows the same branch');
  assert.equal(refreshOf(PROGRAMME_FILE), 'programme-file');
  for (const other of ['toolkit/shard-timings-1234567', `toolkit/governance-off-${'b'.repeat(32)}`, `${COPIES}-2`, 'feature/x', '', null]) assert.equal(refreshOf(other), null, String(other));
});
