'use strict';
const { capturedStack } = require('./support/captured-stack-fixture.cjs');
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const task=require('../scripts/toolkit-claude-task-session.cjs');
const clone=x=>JSON.parse(JSON.stringify(x));

test('Claude qualification task profiles refuse the GPT stack for both lead roles',()=>{
 for(const role of ['G0','G1'])assert.throws(()=>task.createTaskSessionProfile({
  ...capturedStack('owner-gpt'),control_root:path.join(os.tmpdir(),'synthetic-gpt-profile'),
  cwd:path.resolve(__dirname,'../..'),session_id:'synthetic-gpt-parent',role
 }),{code:'CLAUDE_NATIVE_ROUTE_UNSUPPORTED'},role);
});
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'claude-task-qualified-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const profile=task.createTaskSessionProfile({ ...capturedStack('owner-claude'),control_root:root,cwd:root,session_id:'controlled-parent',role:'G1'});
 // The parent serves on its pinned route: the newest main-thread assistant entry names its model and effort.
 const transcript=path.join(root,'parent-transcript.jsonl');
 fs.writeFileSync(transcript,JSON.stringify({type:'assistant',effort:'high',message:{model:'claude-opus-5-6',content:[{type:'text',text:'working'}]}})+'\n');
 const event=(id,toolInput={model:'haiku'})=>({hook_event_name:'PreToolUse',tool_name:'Agent',session_id:profile.session_id,cwd:root,tool_use_id:id,transcript_path:transcript,tool_input:toolInput});
 const pre=(e,agent_route={environment:{}})=>task.taskPrecheck(e,{profile,agent_route});
 return{root,profile,transcript,event,pre};
}
const receiptOf=(f,e)=>JSON.parse(fs.readFileSync(task.receiptPath(f.profile,e.tool_use_id),'utf8'));
test('task profile binds the exact parent route and mandatory host ask, with no helper route',t=>{
 const f=fixture(t),config=task.renderSessionConfiguration(f.profile,path.resolve(__dirname,'../scripts/toolkit-claude-agent-hook.cjs'));
 assert.equal(f.profile.schema,task.SCHEMA);assert.equal(task.SCHEMA,'toolkit.v3.claude-task-session.v3');
 assert.equal(f.profile.purpose,'QUALIFICATION_ONLY');assert.equal(f.profile.inference_authority,'NONE_FROM_PROFILE');
 assert.deepEqual(f.profile.parent,{model:'claude-opus-5-6',effort:'high'});
 assert.match(f.profile.registry_revision,/^[a-f0-9]{64}$/);
 assert.equal(Object.hasOwn(f.profile,'helper'),false);assert.equal(Object.hasOwn(f.profile,'helper_identity'),false);
 assert.equal(Object.hasOwn(f.profile.native_control,'leaf_disallowed_tools'),false);
 assert.equal(Object.hasOwn(config,'agents'),false);
 assert.deepEqual(config.settings.permissions.ask,['Agent','Task']);assert.equal(config.settings.hooks.PreToolUse[0].hooks[0].timeout,10);
 assert.equal(JSON.stringify(f.profile).includes('broader-native'),false);
 const changed=clone(f.profile);changed.resource_control.consumption_bounds=15;assert.throws(()=>task.validateTaskSessionProfile(changed),/PROFILE_DRIFT/);
 const g0=task.createTaskSessionProfile({ ...capturedStack('owner-claude'),control_root:f.root,cwd:f.root,session_id:'controlled-parent',role:'G0'});
 assert.deepEqual(g0.parent,{model:'claude-opus-5-6',effort:'xhigh'},'G0 leads on the discovery route');
});
test('actual task profile file is pinned and neither raw arguments nor global profile can select it',t=>{
 const f=fixture(t),file=path.join(f.root,'profiles','claude-task-session.json');fs.mkdirSync(path.dirname(file));const bytes=Buffer.from(JSON.stringify(f.profile));fs.writeFileSync(file,bytes);
 const pin=crypto.createHash('sha256').update(bytes).digest('hex');assert.deepEqual(task.readPinnedTaskProfile(f.root,pin),f.profile);
 fs.writeFileSync(file,JSON.stringify({...f.profile,session_id:'changed'}));assert.throws(()=>task.readPinnedTaskProfile(f.root,pin),/PIN_DRIFT/);
 assert.throws(()=>task.createTaskSessionProfile({ ...capturedStack('owner-claude'),control_root:path.join(os.homedir(),'.ai-agent-toolkit','agent-control'),cwd:f.root,session_id:'parent'}),/GLOBAL_PROFILE_FORBIDDEN/);
});
test('a parent launch passes the precheck only when strictly cheaper than the parent, and a caller mismatch or replay drift is refused',async t=>{
 const f=fixture(t);
 const cheaper=f.event('cheaper'),passed=await f.pre(cheaper);
 assert.equal(passed.hookSpecificOutput.permissionDecision,'ask');
 assert.equal(receiptOf(f,cheaper).decision,'ROUTE_PRECHECK_PASSED');
 assert.deepEqual(await f.pre(cheaper),passed,'an identical replay of the same launch is idempotent');
 const inherits=f.event('inherits',{}),denied=await f.pre(inherits);
 assert.equal(denied.hookSpecificOutput.permissionDecision,'deny');
 assert.equal(receiptOf(f,inherits).decision,'DENY');
 const mismatch=f.event('mismatch');mismatch.session_id='another-session';
 assert.equal((await f.pre(mismatch)).hookSpecificOutput.permissionDecisionReason,'CLAUDE_TASK_CALLER_MISMATCH');
 assert.equal(receiptOf(f,mismatch).decision,'DENY');
 await assert.rejects(()=>f.pre({...cheaper,tool_input:{model:'sonnet'}}),{code:'CLAUDE_PRECHECK_REPLAY_OR_DRIFT'},'the same tool_use_id with different input cannot rewrite its receipt');
});
test('installed command entry reads only pinned task profile and writes exact precheck receipt without global activation',t=>{
 const f=fixture(t),profileFile=path.join(f.root,'profiles/claude-task-session.json');fs.mkdirSync(path.dirname(profileFile));
 const profileBytes=Buffer.from(JSON.stringify(f.profile));fs.writeFileSync(profileFile,profileBytes);
 const env={...process.env,AI_AGENT_TOOLKIT_CONTROL_ROOT:f.root,TOOLKIT_CLAUDE_TASK_PROFILE_SHA256:crypto.createHash('sha256').update(profileBytes).digest('hex')};
 for(const name of ['CLAUDE_CODE_SUBAGENT_MODEL','CLAUDE_CODE_SUBAGENT_MODEL_FORCE','CLAUDE_CODE_SUBAGENT_EFFORT','CLAUDE_CODE_EFFORT_LEVEL','CLAUDE_EFFORT','TOOLKIT_NATIVE_HELPER_BINDING','TOOLKIT_NATIVE_HELPER_BINDING_SHA256'])delete env[name];
 const cp=require('node:child_process'),command=path.resolve(__dirname,'../scripts/toolkit-claude-agent-hook.cjs');
 const launch=e=>cp.spawnSync(process.execPath,[command],{input:JSON.stringify(e),env,encoding:'utf8',timeout:10000});
 // A launch on a cheaper model than the parent's route passes to the host's own permission prompt.
 const cheaper=f.event('command-cheaper'),passed=launch(cheaper);
 assert.equal(passed.status,0,passed.stderr);assert.equal(JSON.parse(passed.stdout).hookSpecificOutput.permissionDecision,'ask');
 assert.equal(receiptOf(f,cheaper).decision,'ROUTE_PRECHECK_PASSED');
 // A launch that names no model inherits the parent's own route, so it is refused and the receipt says so.
 const inherits=f.event('command-inherits',{}),refused=launch(inherits);
 assert.equal(JSON.parse(refused.stdout).hookSpecificOutput.permissionDecision,'deny',refused.stderr);
 assert.equal(receiptOf(f,inherits).decision,'DENY');
 assert.equal(fs.existsSync(path.join(f.root,'profiles/claude-code.json')),false,'qualification never rewrites/selects global production topology');
});
// A resumed or forked agent keeps the route it already has, so a cheaper model named beside a session
// transition proves nothing: the precheck refuses every transition field before the cost check, with
// the same list and reason as the gate-run helper policy.
for(const [field,value] of [['resume','agent-1'],['fork',true],['fork_context',true],['fork_turns','all'],['session_id','old-session'],['sessionID','old-session']]){
 test(`a parent launch that sets ${field} is refused before the cost check, even on a cheaper model`,async t=>{
  const f=fixture(t),launch=f.event(`transition-${field}`,{model:'haiku',[field]:value}),denied=await f.pre(launch);
  assert.equal(denied.hookSpecificOutput.permissionDecision,'deny');
  assert.ok(denied.hookSpecificOutput.permissionDecisionReason.includes(`cannot resume or fork a session (${field});`),denied.hookSpecificOutput.permissionDecisionReason);
  assert.equal(receiptOf(f,launch).decision,'DENY');
 });
}
