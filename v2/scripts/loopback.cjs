// Defence in depth for the local Node process. No provider SDK or credentials
// enter this target. A hosted deployment additionally needs network policy.
const net = process.getBuiltinModule('node:net');
const allowed = new Set(['localhost', '127.0.0.1', '::1','[::1]']);
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
  const [options]=net._normalizeArgs(args);
  if (options.path || !allowed.has(options.host || 'localhost')) throw Error('Outbound connection disabled');
  return connect.apply(this,args);
};
const original=global.fetch;
global.fetch=async (input,init)=>{
  const url=new URL(typeof input==='string'||input instanceof URL? input : input.url);
  if (!allowed.has(url.hostname)) throw Error('Outbound fetch disabled');
  return original(input,init);
};
