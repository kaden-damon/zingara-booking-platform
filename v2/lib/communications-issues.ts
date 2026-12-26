import {getStaffIssueResolutionTime} from '@/lib/staffIssues';
import {issueScope} from './issue-identity';
import {db} from './db';
import type {Actor,Venue} from './common';

type Filter={q?:string;venue?:string;outcome?:string;page?:string};
export const issueOutcomes={'local inbox':'Local inbox',suppressed:'Suppressed','recipient unavailable':'Recipient unavailable'};
type Notice={issue:string;at:string;venue:Venue;recipient:string;cc:string|null;outcome:keyof typeof issueOutcomes;
  subject:string;message:string;created:string;summary:string;completed:string};

export function issueNotifications(user:Actor,filter:Filter){
  const grant=issueScope(user);
  const venues=grant.venues as Venue[];
  const store=db();
  const requested=Number(filter.page);
  const page=Number.isSafeInteger(requested)&&requested>=1&&requested<=100000?requested:1;
  const venue=venues.find(v=>v===filter.venue)??'';
  const outcome=filter.outcome&&Object.hasOwn(issueOutcomes,filter.outcome)?filter.outcome:'';
  const q=filter.q?.trim().slice(0,100)??'';
  const filters={q,venue,outcome};
  const ready=store.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN('issue_notices','issue_changes')").get()?.n===2;
  if(!ready)return {venues,filters,page,more:false,notices:[]};
  // Bind the original recipient and venue to both the verified closure and the current report.
  // A manager's right to edit a report alone never places them on its delivery list.
  const args:(number|string)[]=[JSON.stringify(venue?[venue]:venues),user.id,grant.generation,Number(grant.manager),user.id,grant.generation];
  let where=` WHERE n.topic='staff-issue-resolution' AND c.venue IN (SELECT value FROM json_each(?))
    AND n.recipient=c.reporter AND (
      (n.recipient=? AND n.outcome<>'recipient unavailable' AND json_extract(c.data,'$.reporterGeneration')=?
        AND json_extract(current.data,'$.reporterGeneration')=json_extract(c.data,'$.reporterGeneration'))
      OR (?=1 AND n.cc=? AND json_extract(c.data,'$.ccGeneration')=?))
    AND c.reporter=current.reporter AND c.venue=current.venue
    AND json_extract(c.data,'$.status')='completed' AND json_extract(c.data,'$.completedAt')=n.at`;
  if(outcome){where+=' AND n.outcome=?';args.push(outcome)}
  if(q){
    where+=" AND instr(lower(n.subject||' '||json_extract(c.data,'$.title')),lower(?))>0";
    args.push(q);
  }
  const rows=store.prepare(`SELECT n.issue,n.at,n.recipient,n.cc,n.outcome,n.subject,c.venue,
    CASE WHEN n.outcome='local inbox' THEN n.message ELSE '' END message,
    json_extract(c.data,'$.created') created,json_extract(c.data,'$.title') summary,json_extract(c.data,'$.completedAt') completed
    FROM issue_notices n JOIN issue_changes c ON c.id=n.issue AND c.revision=n.revision
    JOIN issue_changes current ON current.id=n.issue AND current.revision=(SELECT max(revision) FROM issue_changes WHERE id=n.issue)
    ${where} ORDER BY n.at DESC,n.issue DESC LIMIT 21 OFFSET ?`).all(...args,(page-1)*20) as unknown as Notice[];
  const notices=rows.slice(0,20).map(row=>({...row,elapsed:getStaffIssueResolutionTime(row.created,row.completed)}));
  return {venues,filters,page,more:rows.length>20,notices};
}
