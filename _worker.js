const SITE_ORIGIN = "https://yfeyiyrfjiuyfwfg-sketch.github.io";
const JSON_HEADERS = {"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"};
function corsHeaders(origin){return {"access-control-allow-origin":origin===SITE_ORIGIN?SITE_ORIGIN:"null","access-control-allow-methods":"GET, POST, OPTIONS","access-control-allow-headers":"Content-Type, Accept","access-control-max-age":"86400","vary":"Origin"};}
function json(data,status=200,origin=""){return new Response(JSON.stringify(data),{status,headers:{...JSON_HEADERS,...corsHeaders(origin)}});}
function letterCount(v){return (String(v??"").match(/\p{L}/gu)||[]).length;}
function distinctCount(v){return new Set(Array.from(String(v??"").toLowerCase().replace(/\s/g,""))).size;}
function looksFake(v){const t=String(v??"").trim().toLowerCase();if(!t||/(.)\1{4,}/u.test(t))return true;const c=t.replace(/[\s\p{P}\p{S}]/gu,"");if(c.length>=6&&distinctCount(c)<=2)return true;return /^(test|تست|asdf|qwerty|ندارم|هیچی|نمیدانم|نامشخص|abc|12345|[.\-]{4,})$/iu.test(t);}
function validateReview(name,text,rating,clientId){
 if(typeof clientId!=="string"||!/^[a-zA-Z0-9-]{16,100}$/.test(clientId))return "شناسه مرورگر معتبر نیست؛ صفحه را تازه‌سازی کنید.";
 if(name.length<3||name.length>60||letterCount(name)<3||distinctCount(name)<4||looksFake(name))return "نام واقعی با حداقل ۳ حرف وارد کنید.";
 if(text.length<20||text.length>700||letterCount(text)<8||distinctCount(text)<8||looksFake(text))return "نظر واقعی را با حداقل ۲۰ نویسه وارد کنید؛ متن کوتاه یا تکراری پذیرفته نمی‌شود.";
 if(!Number.isInteger(rating)||rating<1||rating>5)return "انتخاب امتیاز یک تا پنج ستاره الزامی است.";
 return null;
}
async function getRecentReviews(kv){const listing=await kv.list({prefix:"review:",limit:1000});const keys=listing.keys.slice().sort((a,b)=>b.name.localeCompare(a.name)).slice(0,100);const values=await Promise.all(keys.map(k=>kv.get(k.name,"json")));return values.filter(Boolean).sort((a,b)=>Number(b.createdAt)-Number(a.createdAt)).slice(0,100);}
async function handleReviews(request,env,origin){
 if(request.method!=="GET"&&request.method!=="POST")return json({error:"روش درخواست پشتیبانی نمی‌شود."},405,origin);
 if(!env.REVIEWS_KV)return json({error:"فضای KV متصل نیست؛ متغیر REVIEWS_KV را به Worker وصل کنید."},503,origin);
 const kv=env.REVIEWS_KV;
 try{
  if(request.method==="GET"){const url=new URL(request.url),clientId=url.searchParams.get("clientId")||"",valid=/^[a-zA-Z0-9-]{16,100}$/.test(clientId);const [reviews,marker]=await Promise.all([getRecentReviews(kv),valid?kv.get("client:"+clientId,"json"):Promise.resolve(null)]);return json({reviews,hasReviewed:Boolean(marker)},200,origin);}
  const size=Number(request.headers.get("content-length")||"0");if(size>12000)return json({error:"حجم درخواست بیش از حد است."},413,origin);
  let body;try{body=await request.json();}catch{return json({error:"متن درخواست معتبر نیست."},400,origin);}
  if(String(body.website||"").trim())return json({error:"درخواست معتبر نیست."},400,origin);
  const name=String(body.name||"").trim().replace(/\s+/g," "),text=String(body.text||"").trim().replace(/\s+/g," "),rating=Number(body.rating),clientId=String(body.clientId||"");
  const validationError=validateReview(name,text,rating,clientId);if(validationError)return json({error:validationError},400,origin);
  const markerKey="client:"+clientId;if(await kv.get(markerKey,"json"))return json({error:"از این مرورگر قبلاً نظر ثبت شده است."},409,origin);
  const createdAt=Date.now(),id=crypto.randomUUID(),review={id,name,text,rating,createdAt},reviewKey="review:"+String(createdAt).padStart(13,"0")+":"+id;
  await kv.put(reviewKey,JSON.stringify(review));await kv.put(markerKey,JSON.stringify({reviewId:id,createdAt}),{expirationTtl:31536000});
  const recent=await kv.list({prefix:"review:",limit:1000});if(recent.keys.length>100){const oldest=recent.keys.sort((a,b)=>a.name.localeCompare(b.name)).slice(0,recent.keys.length-100);await Promise.all(oldest.map(k=>kv.delete(k.name)));}
  return json({review},201,origin);
 }catch{return json({error:"ذخیره‌سازی نظر موقتاً در دسترس نیست. دوباره امتحان کنید."},500,origin);}
}
export default {async fetch(request,env){const url=new URL(request.url),origin=request.headers.get("Origin")||"";if(origin!==SITE_ORIGIN)return json({error:"مبدأ درخواست مجاز نیست."},403,origin);if(request.method==="OPTIONS")return new Response(null,{status:204,headers:corsHeaders(origin)});if(url.pathname==="/api/reviews")return handleReviews(request,env,origin);return json({error:"مسیر پیدا نشد."},404,origin);}};
