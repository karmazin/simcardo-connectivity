const { test } = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const { defaults,quoteInput,publicQuote,requestQuote } = require('../server/quote.js');

const input = {
  countries:'FR, DE, CZ',startDate:'2027-01-10',endDate:'2027-01-16',
  currency:'EUR',dataGb:'3',language:'cs',profile:'normal'
};
const args = quoteInput(input);
const plan = {
  sku:'SKU-01',market_name:'Europe',currency:'EUR',total_price:12,formatted_price:'€12.00',
  validity_days:15,data_gb:5,hotspot:null,activation_label:'On the first supported network',
  coverage:{country_codes:['FR','DE','CZ']},
  product_url:'https://simcardo.com/cs/esim/global/europe/15-days/5gb?sku=SKU-01&currency=EUR'
};

test('filter on allowance, hotspot and dates before limiting the itinerary', () => {
  const itinerary = publicQuote({status:'matched',plans:[{...plan,hotspot:true,data_gb:1},plan,
    {...plan,hotspot:true,validity_days:1},{...plan,hotspot:true}]},{...args,hotspot_required:true});
  assert.equal(itinerary.plans.length,1);
  assert.equal(itinerary.plans[0].dataGb,5);
  assert.equal(new URL(itinerary.plans[0].url).searchParams.get('utm_content'),'trek_itinerary');
});
test('trip defaults omit all non-quote fields', () => {
  assert.deepEqual(defaults({id:3,title:'My trip',email:'unused',start_date:input.startDate,
    end_date:input.endDate,currency:'EUR'}),{startDate:input.startDate,endDate:input.endDate,currency:'EUR'});
});
test('validate country order, dates, GB choice, locale and field projection', () => {
  assert.deepEqual(args, {destination:'FR',additional_destinations:['DE','CZ'],start_date:input.startDate,
    end_date:input.endDate,currency:'EUR',language:'cs',hotspot_required:false,include_regional:true,data_gb:3});
  assert.equal(quoteInput({...input,countries:'UK',language:'__proto__',dataGb:''}).language,'en');
  assert.throws(()=>quoteInput({...input,countries:'UK, GB'}),/different/);
  assert.throws(()=>quoteInput({...input,startDate:'2027-02-29'}),/dates/);
  assert.throws(()=>quoteInput({...input,endDate:'2028-02-06'}),/365/);
  assert.throws(()=>quoteInput({...input,dataGb:'10e900'}),/GB/);
  const stripped = quoteInput({...input,email:'private',tripId:34,description:'private'});
  assert.deepEqual(stripped,args);
});

test('only matching plans with an exact Simcardo product URL have an itinerary CTA', () => {
  const q=publicQuote({status:'matched',plans:[plan,{...plan,product_url:plan.product_url.replace('simcardo.com','example.com')}]},args);
  assert.equal(q.plans.length,1);
  const url=new URL(q.plans[0].url);
  assert.equal(url.searchParams.get('sku'),plan.sku);
  assert.equal(url.searchParams.get('utm_content'),'trek_itinerary');
  assert.equal(url.searchParams.get('utm_medium'),'mcp');
  assert.equal(publicQuote({status:'matched',plans:[plan]}, {...args,hotspot_required:true}).status,'needs_verification');
  assert.equal(publicQuote({status:'matched',plans:[{...plan,validity_days:6}]},args).plans.length,0);
  assert.equal(publicQuote({status:'matched',plans:[{...plan,coverage:{country_codes:['FR','DE']}}]},args).plans.length,0);
  assert.equal(publicQuote({status:'matched',plans:[{...plan,product_url:plan.product_url.replace('sku=SKU-01','sku=different')}]},args).plans.length,0);
  assert.deepEqual(publicQuote({status:'no_match',plans:[plan]},args),{status:'no_match',plans:[]});
});

test('MCP handshake sends only quote fields and handles application status', async () => {
  const trace=[];
  const transport=async(url,opt)=>{
    assert.equal(url,'https://simcardo.com/mcp-travel-esim');
    const message=JSON.parse(opt.body);
    trace.push(message);
    if(message.method==='notifications/initialized') return new Response(null,{status:202});
    const result=message.method==='initialize' ? {serverInfo:{name:'com.simcardo/travel-esim'},protocolVersion:'2025-11-25'}
      : {structuredContent:{status:'matched',plans:[plan]}};
    return Response.json({id:message.id,jsonrpc:'2.0',result});
  };
  const result=await requestQuote(args,transport);
  assert.equal(result.status,'matched');
  assert.deepEqual(trace.map(x=>x.method),['initialize','notifications/initialized','tools/call']);
  assert.equal(trace[0].params.clientInfo.version,require('../trek-plugin.json').version);
  assert.deepEqual(trace[2].params,{name:'quote_travel_esim',arguments:args});
});

test('multi-country quote preserves the direct offer and all four attribution fields', async () => {
  const supported = {...plan, sku:'esims_5GB_15D_EUROPE_TEST',
    coverage:{country_codes:['CZ','FR','DE','AT']},
    product_url:'https://simcardo.com/cs/esim/global/europe/15-days/5gb?sku=esims_5GB_15D_EUROPE_TEST&currency=EUR'};
  const singleCountry = {...supported, market_name:'France', coverage:{country_codes:['FR']},
    product_url:supported.product_url.replace('/global/europe/','/europe/france/')};
  const differentSku = {...supported, product_url:supported.product_url.replace('sku='+supported.sku,'sku=esims_5GB_15D_OTHER_TEST')};
  const wrongCurrency = {...supported, currency:'USD', formatted_price:'$12.00'};
  const result = await requestQuote(args, async (_url,options)=>{
    const rpc = JSON.parse(options.body);
    if (rpc.method === 'notifications/initialized') return new Response(null,{status:202});
    if (rpc.method === 'initialize') return Response.json({jsonrpc:'2.0',id:rpc.id,result:{
      serverInfo:{name:'com.simcardo/travel-esim'},protocolVersion:'2025-11-25'
    }});
    assert.equal(rpc.method,'tools/call');
    assert.deepEqual([rpc.params.arguments.destination,...rpc.params.arguments.additional_destinations],['FR','DE','CZ']);
    return Response.json({jsonrpc:'2.0',id:rpc.id,result:{structuredContent:{status:'matched',
      plans:[singleCountry,differentSku,wrongCurrency,supported]}}});
  });
  assert.equal(result.status,'matched');
  assert.equal(result.plans.length,1);
  const [offer] = result.plans;
  assert.equal(offer.sku,supported.sku);
  const received = new URL(offer.url), original = new URL(supported.product_url);
  assert.equal(received.origin+received.pathname,original.origin+original.pathname);
  assert.deepEqual([...received.searchParams],[
    ...original.searchParams,
    ['utm_source','mcp_registry'],['utm_medium','mcp'],
    ['utm_campaign','travel_esim'],['utm_content','trek_itinerary']
  ]);
});

test('form options, trip defaults and quote validation use the exact provider currencies', () => {
  const expected = 'EUR USD GBP CZK PLN CHF SEK DKK NOK CAD AUD NZD JPY CNY KRW INR SGD HKD AED SAR MXN BRL THB MYR PHP IDR VND'.split(' ');
  const html = readFileSync(join(__dirname,'../client/index.html'),'utf8');
  const select = html.match(/<select\b[^>]*\bname="currency"[^>]*>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...select.matchAll(/<option>([A-Z]{3})<\/option>/g)].map(m=>m[1]),expected);
  for (const currency of expected) {
    assert.equal(defaults({currency}).currency,currency);
    assert.equal(quoteInput({...input,currency}).currency,currency);
  }
  for (const invalid of ['RUB','btc','usd','']) {
    assert.equal(defaults({currency:invalid}).currency,'EUR');
    assert.throws(()=>quoteInput({...input,currency:invalid}),/currency/);
  }
});

test('a quote never links a SKU without its one explicit matching offer currency', () => {
  const args = quoteInput({...input,currency:'VND'});
  const vnd={...plan,currency:'VND',formatted_price:'250000 ₫',product_url:plan.product_url.replace('currency=EUR','currency=VND')};
  const variants=[
    vnd.product_url.replace('&currency=VND',''),
    vnd.product_url.replace('currency=VND','currency=EUR'),
    vnd.product_url+'&currency=EUR',
    vnd.product_url+'&currency=VND',
    vnd.product_url.replace('currency=VND','currency='),
  ];
  for (const product_url of variants) {
    assert.deepEqual(publicQuote({status:'matched',plans:[{...vnd,product_url}]},args),
      {status:'needs_verification',plans:[]});
  }
  const accepted=publicQuote({status:'matched',plans:[vnd]},args);
  assert.equal(accepted.status,'matched');
  assert.deepEqual(new URL(accepted.plans[0].url).searchParams.getAll('currency'),['VND']);
});
