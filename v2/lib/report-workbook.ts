import {workbookColour} from './palette';
import ExcelJS from 'exceljs';
import {exportHeadings,type ReportRows} from './reports';
import {isExactBookingReferenceSearch} from '@/lib/adminBookingList';
import {selectedAddons,type Filters} from './register';

export async function ledgerWorkbook(rows:ReportRows,filters:Filters,actor:string){
  // The projection has no reliable modification times. Keep this operational
  // extract separate from the full register workbook, with no fabricated dates.
  const book=new ExcelJS.Workbook();
  book.creator='Zingara';
  const sheet=book.addWorksheet('Bookings',{views:[{state:'frozen',xSplit:1,ySplit:1}]});
  const headings=exportHeadings(rows);
  sheet.columns=headings.map((header,i)=>({header,width:[22,28,18,21,14,19,10,38,26,22,22,19,19,19,17,21,24,20,20,24,24][i]}));
  sheet.addRows(rows);
  sheet.autoFilter={from:'A1',to:sheet.getCell(1,headings.length).address};
  const summary=book.addWorksheet('Scope');
  summary.columns=[{width:26},{width:55}];
  summary.addRows([['Booking records','Zingara · Box Office'],['Exported by',actor],['Exported at (UTC)',new Date().toISOString()],
    ['Matching bookings',rows.length],['Archive scope',isExactBookingReferenceSearch(filters.q??'')?'All states':filters.archived==='1'?'Archived':'Active'],
    ...Object.entries(filters).map(([key,value])=>[key,key==='addons'?selectedAddons(value).join(', '):value])]);
  for(const s of [sheet,summary]){
    const header=s.getRow(1);
    header.height=28;
    header.font={bold:true,color:{argb:workbookColour('black')}};
    header.fill={type:'pattern',pattern:'solid',fgColor:{argb:workbookColour('yellow')}};
    header.alignment={vertical:'middle'};
  }
  const currency='"R"#,##0.00';
  if(headings.length>16){
    sheet.getColumn(18).numFmt=currency;
    sheet.getColumn(19).numFmt=currency;
  }
  for(const n of [12,13,14]){
    sheet.getColumn(n).numFmt=currency;
    const total=summary.addRow([headings[n-1],rows.reduce((sum,r)=>sum+Math.round(Number(r[n-1])*100),0)/100]);
    total.getCell(2).numFmt=currency;
  }
  sheet.pageSetup={orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:'1:1'};
  return new Uint8Array(await book.xlsx.writeBuffer());
}
