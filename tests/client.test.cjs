const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const code=readFileSync(join(__dirname,'../client/app.js'),'utf8');
class Element {
  listeners={};
  children=[];
  textContent='';
  disabled=false;
  addEventListener(type,callback){this.listeners[type]=callback;}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  get childElementCount(){return this.children.length;}
  emit(type,event={}){return this.listeners[type]?.({target:this,preventDefault(){},...event});}
}

function fixture(){
  const fields={countries:'',startDate:'',endDate:'',profile:'normal',dataGb:'',currency:'EUR',hotspot:'on'};
  const form=new Element(), button=new Element(), status=new Element(), results=new Element();
  form.elements=Object.fromEntries(Object.entries(fields).map(([name,value])=>[name,{name,value}]));
  form.elements.hotspot.checked=false;
  form.reset=()=>{
    for(const [name,value] of Object.entries(fields))form.elements[name].value=value;
    form.elements.hotspot.checked=false;
  };
  const selectors={'#form':form,'#search':button,'#status':status,'#results':results};
  class FormData {
    constructor(form){this.entries=Object.entries(form.elements)
      .filter(([name,el])=>name!=='hotspot'||el.checked).map(([name,el])=>[name,el.value]);}
    [Symbol.iterator](){return this.entries[Symbol.iterator]();}
  }
  const requests=[],opened=[];
  let context;
  const trek={
    context:{locale:'cs'},
    onContext(handler){context=handler;},
    invoke(path,options){return new Promise((resolve,reject)=>{requests.push({path,options,resolve,reject});});},
    openExternal(url){opened.push(url);},
  };
  vm.runInNewContext(code,{FormData,URL,trek,document:{querySelector:s=>selectors[s],createElement:()=>new Element()}});
  function edit(name,value,type='input'){
    const field=form.elements[name];
    if(name==='hotspot')field.checked=value;
    else field.value=value;
    form.emit(type,{target:field});
  }
  return {form,button,status,results,requests,opened,edit,ctx:id=>context({tripId:id}),
    submit:()=>form.emit('submit'),cta:()=>results.children[0]?.children.at(-1)};
}

const tripDefaults={startDate:'2027-01-10',endDate:'2027-01-16',currency:'CHF'};
const offer=(sku,currency='EUR')=>({
  sku,days:15,dataGb:3,price:'A fixture price',
  url:`https://simcardo.com/cs/esim/global/europe/15-days/3gb?sku=${sku}&currency=${currency}&utm_source=mcp_registry&utm_medium=mcp&utm_campaign=travel_esim&utm_content=trek_itinerary`
});
const match=(...plans)=>({status:'matched',plans});

test('an edit invalidates rendered and pending quotes, and only the current offer opens',async()=>{
  const ui=fixture();
  const initial=ui.ctx(1);
  ui.requests[0].resolve({...tripDefaults,currency:'EUR'});
  await initial;
  ui.edit('countries','FR, DE, CZ');
  const first=ui.submit();
  ui.requests[1].resolve(match(offer('first')));
  await first;
  const staleCta=ui.cta();
  assert.ok(staleCta);
  ui.edit('countries','DE, AT');
  assert.equal(ui.results.childElementCount,0);
  staleCta.emit('click');
  assert.deepEqual(ui.opened,[]);

  const old=ui.submit();
  assert.equal(ui.button.disabled,true);
  ui.edit('currency','VND','change');
  assert.equal(ui.button.disabled,false);
  assert.match(ui.status.textContent,/Check current plans again/);
  const fresh=ui.submit();
  assert.equal(ui.requests[3].options.body.currency,'VND');
  assert.equal(ui.requests[3].options.body.countries,'DE, AT');
  ui.edit('countries','DE, AT','change'); // late blur for the already submitted value
  assert.equal(ui.button.disabled,true);
  ui.requests[2].reject(Error('late request failed'));
  await old;
  assert.equal(ui.button.disabled,true);
  assert.match(ui.status.textContent,/Checking current/);
  ui.requests[3].resolve(match(offer('wrong-currency'),offer('latest','VND')));
  await fresh;
  assert.equal(ui.button.disabled,false);
  assert.equal(ui.results.childElementCount,1);
  ui.cta().emit('click');
  assert.deepEqual(ui.opened,[offer('latest','VND').url]);
});

test('a late successful quote cannot repopulate offers after editing without another submit',async()=>{
  const ui=fixture();
  const first=ui.ctx(1);
  ui.requests[0].resolve(tripDefaults);
  await first;
  ui.edit('countries','FR, DE');
  const slow=ui.submit();
  ui.edit('endDate','2027-01-22');
  ui.requests[1].resolve(match(offer('stale','CHF')));
  await slow;
  assert.equal(ui.results.childElementCount,0);
  assert.equal(ui.button.disabled,false);
  assert.match(ui.status.textContent,/Check current plans again/);
});

test('editing any quote field removes the old CTA, including a native checkbox toggle',async()=>{
  const edits={countries:'JP',startDate:'2027-01-11',endDate:'2027-01-22',profile:'heavy',dataGb:'5',currency:'VND',hotspot:true};
  for(const [name,value] of Object.entries(edits)){
    const ui=fixture();
    const first=ui.ctx(1);
    ui.requests[0].resolve(tripDefaults);
    await first;
    ui.edit('countries','FR, DE');
    const ready=ui.submit();
    assert.equal(ui.requests[1].options.body.hotspot,false);
    ui.requests[1].resolve(match(offer('first','CHF')));
    await ready;
    const cta=ui.cta();
    assert.ok(cta,name);
    ui.edit(name,value);
    assert.equal(ui.results.childElementCount,0,name);
    cta.emit('click');
    assert.deepEqual(ui.opened,[],name);
    const fresh=ui.submit();
    assert.equal(ui.requests[2].options.body[name],value,name);
    ui.requests[2].resolve({status:'no_match'});
    await fresh;
  }
});

test('changing trips cannot show a late quote from the previous trip',async()=>{
  const ui=fixture();
  const first=ui.ctx(1);
  ui.requests[0].resolve(tripDefaults);
  await first;
  ui.edit('countries','FR, DE');
  const oldQuote=ui.submit();

  const second=ui.ctx(2);
  ui.requests[2].resolve({...tripDefaults,currency:'USD'});
  await second;
  ui.edit('countries','US');
  const currentQuote=ui.submit();
  ui.requests[3].resolve(match(offer('current-trip','USD')));
  await currentQuote;
  ui.requests[1].resolve(match(offer('previous-trip','CHF')));
  await oldQuote;
  assert.equal(ui.results.childElementCount,1);
  ui.cta().emit('click');
  assert.deepEqual(ui.opened,[offer('current-trip','USD').url]);
});

test('only untouched fields receive current trip defaults, and never after a quote starts',async()=>{
  const ui=fixture();
  const old=ui.ctx(1), current=ui.ctx(2);
  ui.edit('countries','FR, DE, CZ');
  ui.edit('startDate','2027-02-01');
  ui.edit('startDate','');
  ui.edit('currency','JPY','change');
  ui.edit('currency','EUR','change');
  ui.requests[0].resolve({startDate:'2027-03-01',endDate:'2027-03-02',currency:'CNY'});
  await old;
  assert.equal(ui.form.elements.endDate.value,'');
  ui.requests[1].resolve(tripDefaults);
  await current;
  assert.equal(ui.form.elements.startDate.value,'');
  assert.equal(ui.form.elements.endDate.value,tripDefaults.endDate);
  assert.equal(ui.form.elements.currency.value,'EUR');
  assert.equal(ui.form.elements.countries.value,'FR, DE, CZ');

  const delayed=ui.ctx(3);
  ui.edit('countries','JP');
  ui.edit('startDate','2027-04-01');
  ui.edit('endDate','2027-04-05');
  const quote=ui.submit();
  ui.requests[3].resolve(match(offer('manual')));
  await quote;
  ui.requests[2].resolve(tripDefaults);
  await delayed;
  assert.equal(ui.form.elements.currency.value,'EUR');
  assert.equal(ui.form.elements.endDate.value,'2027-04-05');
  assert.equal(ui.results.childElementCount,1);
});
