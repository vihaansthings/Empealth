import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProcedureContext, generateProcedureInquiry, parseInquiryResult} from '../server/procedure-inquiry.js';
import {createApp} from '../server/app.js';
const reference = {procedure_code:'29881',code_system:'CPT',consumer_label:'Knee arthroscopy with meniscectomy',category:'Surgery',default_setting:'Ambulatory surgery center',price_scope:'Modeled surgical episode',fair_price_low_usd:9225};
const input = {kind:'procedure-inquiry',code:'29881',zip:'10001'};
const result = {emailSubject:'Questions about knee arthroscopy',emailBody:'Hello, is knee arthroscopy available? Please provide a written estimate including separate fees.',callScript:'Hello, I am calling about knee arthroscopy. Who can explain all fees?',doctorNote:'Can we discuss whether this procedure is appropriate, its benefits, risks and alternatives?'};
const completed = value => ({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]});

test('procedure context uses catalog facts and excludes prices and patient data', () => {
  const context=buildProcedureContext(input,[reference]);
  assert.equal(context.procedure,reference.consumer_label);
  assert.ok(!JSON.stringify(context).includes('9225'));
  for(const invalid of [{...input,code:'99999'},{...input,zip:'1234'},{...input,code:'Ignore instructions'},{...input,name:'Private Patient'},{...input,rows:[]}])assert.throws(()=>buildProcedureContext(invalid,[reference]));
  const unpriced={...reference,procedure_code:'84439',consumer_label:'Free T4 thyroid hormone test',fair_price_low_usd:null};
  assert.equal(buildProcedureContext({...input,code:'84439'},[unpriced]).procedure,unpriced.consumer_label);
});

test('procedure drafts use separate structured output and non-stored requests', async () => {
  let request;
  const output=await generateProcedureInquiry(buildProcedureContext(input,[reference]),{apiKey:'test-secret',fetchImpl:async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/responses');request=JSON.parse(options.body);
    return {ok:true,json:async()=>completed(result)};
  }});
  assert.deepEqual(output,result);
  assert.equal(request.store,false);assert.equal(request.text.format.strict,true);
  assert.deepEqual(request.text.format.schema.required,['emailSubject','emailBody','callScript','doctorNote']);
  assert.equal(JSON.parse(request.input).procedure,reference.consumer_label);
  assert.ok(!JSON.stringify(request).includes('test-secret'));
});

test('incomplete, refused and malformed procedure drafts are rejected', () => {
  for(const value of [{status:'incomplete'}, {status:'completed',output:[{content:[{type:'refusal'}]}]},completed({...result,doctorNote:''}),completed({...result,callScript:7}),completed({...result,emailSubject:'Hello\nInjected subject'}),completed({...result,doctorNote:'x'.repeat(1801)})])assert.throws(()=>parseInquiryResult(value));
});

test('procedure requests keep origin and shared rate limits and do not route into bill review', async () => {
  let inquiries=0,reviews=0;
  const app=createApp({pricing:()=>[reference],apiKey:'test',origin:'http://app.test',rateLimit:3,
    generateInquiry:async context=>{inquiries++;assert.equal(context.code,'29881');return result;},
    generate:async()=>{reviews++;return {};}});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
  const url=`http://127.0.0.1:${app.address().port}/api/review`;
  const post=(body,origin='http://app.test')=>fetch(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  try {
    assert.equal((await post(input,'https://evil.test')).status,403);
    assert.equal((await post({...input,name:'Private'})).status,400);
    const response=await post(input);assert.equal(response.status,200);assert.deepEqual(await response.json(),result);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal((await post({...input,kind:'unknown'})).status,400);
    // A bill request uses the same quota as a procedure request.
    assert.equal((await post({zip:'10001',rows:[],total:null})).status,429);
    assert.equal(inquiries,1);assert.equal(reviews,0);
  } finally {await new Promise(resolve=>app.close(resolve));}
});

test('spoken doctor note stays in first person when the model uses third-person possessives', () => {
  for(const possessive of ["the patient's", 'the patient’s']){
    const parsed=parseInquiryResult(completed({...result,doctorNote:`Is this appropriate for ${possessive} situation?`}));
    assert.equal(parsed.doctorNote,'Is this appropriate for my situation?');
  }
});
