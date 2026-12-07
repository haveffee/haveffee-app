const FIREBASE_AUTH_ORIGIN='https://daily-schedule-sync-fc374.firebaseapp.com';
const NBRB_RATES_URL='https://api.nbrb.by/exrates/rates?periodicity=0';
export function createApp({fetcher=globalThis.fetch.bind(globalThis)}={}){
  return {
    async fetch(request,env){
      const url=new URL(request.url);
      if(url.pathname==='/health')return Response.json({ok:true,app:'HVF',mode:'personal'},{headers:{'Cache-Control':'no-store'}});
      if(url.pathname.startsWith('/__/auth/')){
        if(!['GET','POST'].includes(request.method))return new Response('Method not allowed',{status:405});
        // Firebase's documented same-origin reverse proxy. The host is fixed,
        // never taken from a user argument; OAuth parameters are passed unchanged.
        const target=new URL(url.pathname+url.search,FIREBASE_AUTH_ORIGIN);
        const headers=new Headers();
        for(const name of ['Accept','Accept-Language','Content-Type'])if(request.headers.has(name))headers.set(name,request.headers.get(name));
        const response=await fetcher(target.href,{method:request.method,headers,body:request.method==='GET'?undefined:request.body,redirect:'manual'});
        const resultHeaders=new Headers(response.headers);resultHeaders.set('Cache-Control','no-store');
        const location=resultHeaders.get('Location');
        if(location){const destination=new URL(location,target);if(destination.origin===FIREBASE_AUTH_ORIGIN)resultHeaders.set('Location',url.origin+destination.pathname+destination.search+destination.hash);}
        return new Response(response.body,{status:response.status,headers:resultHeaders});
      }
      if(url.pathname==='/api/rates'){
        // Daily exchange rates of the National Bank of Belarus. The upstream address is fixed
        // and no argument of the request reaches it; the browser parses and validates the list.
        if(!['GET','HEAD'].includes(request.method))return Response.json({error:{code:'method_not_allowed',message:'Метод не поддерживается.'}},{status:405,headers:{'Allow':'GET, HEAD','Cache-Control':'no-store'}});
        try{
          const response=await fetcher(NBRB_RATES_URL,{headers:{'Accept':'application/json'}});
          if(!response.ok)throw new Error('upstream '+response.status);
          const list=await response.json();
          if(!Array.isArray(list))throw new Error('upstream format');
          return Response.json(list,{headers:{'Cache-Control':'public, max-age=600'}});
        }catch(error){
          return Response.json({error:{code:'rates_unavailable',message:'Курсы НБРБ сейчас недоступны.'}},{status:502,headers:{'Cache-Control':'no-store'}});
        }
      }
      if(url.pathname==='/api'||url.pathname.startsWith('/api/'))return Response.json({error:{code:'not_found',message:'Маршрут не найден.'}},{status:404,headers:{'Cache-Control':'no-store'}});
      // HTML paths are literal so the offline shell can reject redirects safely.
      if(url.pathname==='/'&&['GET','HEAD'].includes(request.method)){
        url.pathname='/index.html';
        return env.ASSETS.fetch(new Request(url,request));
      }
      return env.ASSETS.fetch(request);
    }
  };
}
export default createApp();
