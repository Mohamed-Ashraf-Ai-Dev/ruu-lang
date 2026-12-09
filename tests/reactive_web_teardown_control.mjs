// Negative control for the teardown race that lost tests/reactive_web.test.js in dispatch run
// 47934019420 (test (node 22), job 147029721797): the test.after hook removed the temp directory
// while Chrome's children were still writing into --user-data-dir, so the whole file failed with
//   not ok 2193 - tests/reactive_web.test.js   failureType: 'hookFailed'
//   error: "ENOTEMPTY: directory not empty, rmdir '/tmp/ruu-reactive-web-m5nZrM/profile-wasm/Default'"
// after both subtests had passed. It is a teardown race, not an assertion.
//
// This stands in for headless Chrome with a process that spawns a child creating new entries deep
// inside the profile, then compares the two teardown hooks. Measured on the branch that fixes it:
//
//   old hook (kill the browser process, then rmSync with maxRetries: 5, retryDelay: 200):
//     8 of 8 trials failed with ENOTEMPTY
//   new hook (kill the process group, wait for its exit, then remove with a bounded wait):
//     0 of 8 trials failed
//
// The stand-in's write cadence is what decides whether the old hook loses. At one new entry every
// 5 ms it failed only 3 of 8 trials, which is the same intermittent shape CI saw; at the cadence
// below (ten entries every 2 ms, closer to what Chrome does while it shuts down) it failed every
// time. Retries are not the fix either way: the directory is not empty because a writer is still
// alive, so a longer fuse only moves the same failure later. Not part of the test run: CI globs
// tests/*.test.js.
//
//   node tests/reactive_web_teardown_control.mjs [trials]
import{spawn}from'node:child_process';
import{mkdtempSync,rmSync,writeFileSync,chmodSync}from'node:fs';
import{join}from'node:path';import{tmpdir}from'node:os';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const trials=Number(process.argv[2]||8);

const fake=join(mkdtempSync(join(tmpdir(),'ctl-bin-')),'fake-browser.sh');
writeFileSync(fake,`#!/bin/bash
p="$1"; mkdir -p "$p/Default/Cache"
( i=0; while [ $i -lt 300 ]; do i=$((i+1)); for j in $(seq 1 10); do echo "$i$j" > "$p/Default/Cache/x$i-$j"; done; sleep 0.002; done ) &
sleep 60
`);
chmodSync(fake,0o755);

async function trial(mode){
  const dir=mkdtempSync(join(tmpdir(),'ctl-'));
  const prof=join(dir,'profile-js');
  const b=spawn(fake,[prof],{stdio:'ignore',detached:true});
  await sleep(200);
  if(mode==='old'){
    const gone=new Promise(r=>b.once('exit',r)); b.kill('SIGKILL'); await gone;
    try{rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});return 'clean';}
    catch(e){return e.code;}
  }
  const gone=new Promise(r=>b.once('exit',r));
  try{process.kill(-b.pid,'SIGKILL');}catch{b.kill('SIGKILL');}
  await Promise.race([gone,sleep(10000)]);
  for(let n=0;n<100;n++){
    try{rmSync(dir,{recursive:true,force:true});return 'clean';}
    catch(e){if(!['ENOTEMPTY','EBUSY','EPERM'].includes(e.code))throw e;await sleep(100);}
  }
  rmSync(dir,{recursive:true,force:true});return 'clean';
}

for(const mode of ['old','new']){
  const out=[];for(let i=0;i<trials;i++)out.push(await trial(mode));
  console.log(`${mode} hook, ${trials} trials:`,out.join(' '),'| failures:',out.filter(x=>x!=='clean').length);
}
