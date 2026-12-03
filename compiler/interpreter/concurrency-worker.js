// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
import {writeSync} from 'node:fs';
import {Interp,setFsRoot,setProgramArgs,setCaps,setNetAllow} from './interpreter.js';
export function runInt64Worker(context, entry, input) {
  setFsRoot(context.fsRoot);setProgramArgs(context.args);setCaps(context.caps??[]);setNetAllow(context.netAllow??[]);
  const interp = new Interp(context.program,context.env,s=>writeSync(1,String(s)+'\n'));
  return interp.callByName(entry,[input]);
}
