import JSZip from 'jszip';
import type {DailyAnalyticsReport} from '@/lib/dailyAnalytics';
import {buildDailyAnalyticsWorkbook} from '@/lib/exports/dailyAnalyticsWorkbook';
import {expectInput} from './access';

// Retain the release master, table ranges, formulae, charts and formatting.
// Its Production assertions and external delivery labels are inappropriate
// for the private ledger. Restrict changes to the specific narrative cells.
export async function dailyWorkbook(report:DailyAnalyticsReport){
  const zip=await JSZip.loadAsync(await buildDailyAnalyticsWorkbook(report));
  const {operations,payments,summary}=report;
  const balances=payments.successfulPayments-payments.fullPayments-payments.depositPayments;
  const operationsText=operations.tickets+' ticket records | '+operations.communications+' local queue entries | Apple Wallet data unavailable';
  const revise=async(sheet:number,cells:Record<string,string>)=>{
    const file='xl/worksheets/sheet'+sheet+'.xml';
    const source=await zip.file(file)?.async('string');
    expectInput(source,'The Daily Analytics template is unavailable.',409);
    let xml=source.replaceAll('LIVE PLATFORM ANALYTICS','ISOLATED ANALYTICS')
      .replaceAll('Authoritative Production activity','Isolated activity, imports excluded')
      .replaceAll('EMAIL-READY','ISOLATED').replaceAll('GENUINE ONLINE','LOCAL ONLINE')
      .replaceAll('Genuine ','Local ').replaceAll('genuine ','local ');
    for(const [cell,value] of Object.entries(cells)){
      const pattern=new RegExp('(<x:c r="'+cell+'"[^>]*t="str"><x:v>)[^<]*(</x:v>)');
      expectInput(pattern.test(xml),'Review the Daily Analytics template.',409);
      xml=xml.replace(pattern,(_,start,end)=>start+value.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+end);
    }
    zip.file(file,xml);
  };
  await revise(1,{
    A27:'• '+payments.successfulPayments+' local receipts include '+payments.fullPayments+' full payments, '+
      payments.depositPayments+' deposits and '+balances+' balance payments.',
    ...(!summary.totalBookings?{A29:'• No seating demand was recorded.'}:{}),
    A31:'• '+summary.newCustomers+' new and '+summary.returningCustomers+' returning customer records. Each local checkout creates a customer record.',
    A32:'• '+operationsText,
    B41:operationsText,
    B42:'No website traffic or conversion data. Import history, external delivery and live refunds are excluded.',
    B43:'Local checkout gross includes fees. EFT uses entry time and the recorded receipt day. Card and wallet subtypes are unavailable.',
  });
  await revise(2,{});
  await revise(3,{A2:'Local checkout and EFT evidence | Pending amounts are attempts only | No external settlement or refunds'});
  await revise(4,{});
  await revise(5,{});
  return zip.generateAsync({type:'uint8array',compression:'DEFLATE',compressionOptions:{level:6}});
}
