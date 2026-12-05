// Copyright (c) 2026 Mohamed Ashraf. MIT licensed; see LICENSE.
// A local without an initializer has no value until every incoming path assigns it.
// States share binding identities, so shadowed names never initialize one another.
export function checkDefiniteAssignment(program, opts = {}) {
  const diagnostics = [];
  let scopes, assigned;
  const snapshot = () => ({scopes: scopes.map(s => new Map(s)), assigned: new Set(assigned)});
  const restore = s => {scopes=s.scopes.map(m=>new Map(m));assigned=new Set(s.assigned);};
  const bind = (name, ready) => {const id={name};scopes.at(-1).set(name,id);if(ready)assigned.add(id);};
  const find = name => {for(let i=scopes.length-1;i>=0;i--)if(scopes[i].has(name))return scopes[i].get(name);};
  const read = n => {
    if(n.segments.length!==1)return;
    const id=find(n.segments[0]);
    if(id&&!assigned.has(id))diagnostics.push({severity:'error',code:'E0706',message:`'${id.name}' may be read before it is assigned`,line:n.line??0,col:n.col??0,...((n.file??opts.file)?{file:n.file??opts.file}:{})});
  };
  const pattern = p => {
    if(!p)return;
    if(p.type==='BindingPattern')bind(p.name,true);
    for(const child of p.elems??[])pattern(child);
    if(p.alts?.length)pattern(p.alts[0]);
  };
  const merge = (base, paths) => {
    restore(base);
    if(!paths.length)return false;
    assigned=new Set([...paths[0].assigned].filter(id=>paths.every(p=>p.assigned.has(id))));
    return true;
  };
  function block(b) {
    scopes.push(new Map());let live=true;
    for(const s of b.stmts??[]){if(!live)break;live=stmt(s);}
    if(live&&b.tail)live=expr(b.tail);
    scopes.pop();return live;
  }
  function stmt(s) {
    switch(s.type){
      case 'Let':
        if(s.init)expr(s.init);
        if(s.pattern)pattern(s.pattern);else bind(s.name,!!s.init);
        return true;
      case 'Return': if(s.value)expr(s.value);return false;
      case 'Break':case 'Continue':return false;
      case 'ExprStmt':return expr(s.expr);
      case 'While':case 'Loop':case 'For':{
        if(s.cond)expr(s.cond);if(s.iter)expr(s.iter);
        const before=snapshot();scopes.push(new Map());if(s.type==='For')bind(s.name,true);
        block(s.body);restore(before);return true;
      }
      case 'Assert':case 'Verify':expr(s.cond);if(s.message){const before=snapshot();expr(s.message);restore(before);}return true;
      default:return expr(s);
    }
  }
  function expr(e) {
    if(!e||typeof e!=='object')return true;
    switch(e.type){
      case 'Path':read(e);return true;
      case 'Interp':for(const part of e.parts)if(part.kind==='expr')expr(part.expr);return true;
      case 'Block':return block(e);
      case 'Assign':{
        // Compound assignment reads the old value; a plain assignment does not.
        expr(e.value);let target=e.target;while(target.type==='Paren')target=target.expr;
        if(target.type==='Path'&&target.segments.length===1){
          if(e.op!=='=')read(target);
          const id=find(target.segments[0]);if(id)assigned.add(id);
        }else expr(target);
        return true;
      }
      case 'If':{
        expr(e.cond);const base=snapshot(),paths=[];
        if(expr(e.then))paths.push(snapshot());restore(base);
        if(!e.otherwise||expr(e.otherwise))paths.push(snapshot());
        return merge(base,paths);
      }
      case 'Match':{
        expr(e.scrutinee);const base=snapshot(),paths=[];
        for(const arm of e.arms){restore(base);scopes.push(new Map());pattern(arm.pattern);if(arm.guard)expr(arm.guard);const live=expr(arm.body);scopes.pop();if(live)paths.push(snapshot());}
        return merge(base,paths);
      }
      case 'Binary':
        expr(e.left);
        if(['&&','||','??'].includes(e.op)){const base=snapshot();expr(e.right);const right=snapshot();merge(base,[base,right]);}
        else expr(e.right);
        return true;
      case 'Closure':{
        const before=snapshot();scopes.push(new Map());for(const p of e.params)bind(p.name,true);expr(e.body);restore(before);return true;
      }
      case 'AtomicBlock':{
        const before=snapshot();expr(e.body);restore(before);return true;
      }
      case 'UnsafeBlock':return expr(e.body);
      case 'Call':expr(e.callee);for(const a of e.args)expr(a);return e.ty?.k!=='never';
      case 'StructLit':for(const f of e.fields)expr(f.value);return true;
      default:
        // Only syntax children, never resolved types, signatures or capture metadata.
        for(const key of ['expr','operand','object','index','lo','hi','origin'])if(e[key])expr(e[key]);
        for(const a of e.elems??[])expr(a);
        return true;
    }
  }
  function fn(f){
    if(!f.body)return;scopes=[new Map()];assigned=new Set();
    for(const p of f.params??[])bind(p.name,true);
    for(const r of f.requires??[])expr(r);
    expr(f.body);
  }
  for(const it of program.items){if(it.type==='Fn')fn(it);else if(it.type==='Impl')for(const f of it.methods)fn(f);}
  return diagnostics;
}
