import ExcelJS from 'exceljs';
import {trainingStatusLabels} from '@/lib/staffTraining';
import {expectInput,todaySA,type Access} from './access';
import {formalVenues as venues} from './common';
import {trainingExportRows} from './training';

export async function trainingWorkbook(access:Access,input:unknown){
  expectInput(input&&typeof input==='object'&&!Array.isArray(input)&&
    Object.keys(input).every(k=>['staffId','status','search'].includes(k)),'Check the export filters.');
  const filters=input as Record<string,unknown>;
  const records=trainingExportRows(access,filters);
  const workbook=new ExcelJS.Workbook();
  workbook.creator='Zingara';
  const sheet=workbook.addWorksheet('Training Register',{views:[{state:'frozen',ySplit:1}]});
  const headings=['Staff Member','Email','Training Topic','Training Date','Start Time','Duration (minutes)',
    'Trainer','Status','Demonstrated Independently','Competencies','Description','Acknowledged At',
    'Venue','Reference','Corrects','Superseded by','Correction reason'];
  const widths=[25,30,32,16,14,19,24,28,27,42,55,23,20,25,25,25,44];
  sheet.columns=headings.map((header,i)=>({header,width:widths[i]}));
  for(const record of records){
    // Local paired staff profiles have no verified delivery address.
    const acknowledged=record.acknowledged?new Date(Date.parse(record.acknowledged.replace(' ','T')+'Z')+7200000):null;
    const row=sheet.addRow([record.student,'',record.title,record.date,record.start,record.minutes,record.instructor,
      trainingStatusLabels[record.status],record.demonstrated?'Yes':'No',record.competencies.join('; '),record.description,
      acknowledged,venues[record.venue],record.ref,record.previous,record.correction,record.reason]);
    row.alignment={vertical:'top',wrapText:true};
    if(acknowledged)row.getCell(12).numFmt='dd mmm yyyy hh:mm "SAST"';
  }
  sheet.autoFilter={from:'A1',to:'Q1'};
  sheet.getRow(1).eachCell(cell=>{
    cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD8C36A'}};
    cell.font={bold:true,color:{argb:'FF090909'}};
  });
  const bytes=new Uint8Array(await workbook.xlsx.writeBuffer());
  // Async rendering never carries a write lock or a stale staff scope.
  expectInput(JSON.stringify(trainingExportRows(access,filters))===JSON.stringify(records),
    'The training register changed. Download it again.',409);
  return {bytes,name:'Zingara_Staff_Training_Register_'+todaySA()+'.xlsx'};
}
