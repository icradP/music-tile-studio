// A degree/chord/rest/extension may last any positive rational number of
// beats: 3/8 = Mi for 1/8 beat, 3*5/12 = Mi for 5/12 beat.
export function timedToken(token){
 const m=/^([^*/\s]+)(?:\*(\d+))?(?:\/(\d+))?$/.exec(token);
 if(!m)return null;
 const a=Number(m[2]??1),b=Number(m[3]??1);
 if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<1||b<1||a/b>512||a/b<1e-6)return null;
 return {symbol:m[1],length:a/b,explicit:m[2]!==undefined||m[3]!==undefined};
}
export function formatTicks(symbol,ticks,ppq){
 const gcd=(a,b)=>b?gcd(b,a%b):a,g=gcd(ticks,ppq),a=ticks/g,b=ppq/g;
 return symbol+(a===1?'':'*'+a)+(b===1?'':'/'+b);
}
