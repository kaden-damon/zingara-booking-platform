import type {Unit} from './floor-model';

export type Shape={kind:'round'|'rectangular'|'booth';width:number;height:number};
export const chairRadius=4.2;
export function tableShape(unit:Unit):Shape{
  return unit.shape??(unit.zone==='royal-booths'?{kind:'booth',width:48,height:30}:
    unit.zone==='royal-balcony'||unit.capacity>6?{kind:'rectangular',width:48,height:30}:
    {kind:'round',width:38,height:38});
}
export function validShape(shape:Shape){
  if(!shape||!['round','rectangular','booth'].includes(shape.kind)||Object.keys(shape).length!==3||
    !Number.isSafeInteger(shape.width)||!Number.isSafeInteger(shape.height)||
    shape.width<24||shape.height<20||shape.width>1030||shape.height>890)return false;
  return shape.kind!=='round'||shape.width===shape.height;
}
export const shapeDiffers=(a?:Shape|null,b?:Shape|null)=>a?.kind!==b?.kind||a?.width!==b?.width||a?.height!==b?.height;

// Chair identities belong to the unit and retain their number after rotation
// or a drawing change. Unverified stock has no inferred geometry.
export function chairLocations(unit:Unit){
  const {kind,width,height}=tableShape(unit);
  const count=unit.capacity>0&&unit.capacity<=10&&!unit.kind?unit.capacity:0;
  return Array.from({length:count},(_,i)=>{
    const angle=i/count*Math.PI*2-Math.PI/2;
    const side=Math.ceil(count/2),n=i<side?side:count-side;
    return {slot:i+1,x:kind==='round'?Math.cos(angle)*(width/2+7):((i%side+0.5)/n-0.5)*(width+1),
      y:kind==='round'?Math.sin(angle)*(width/2+7):(i<side?-1:1)*(height/2+7)};
  });
}

// Drop only onto the closest socket of an eligible unit. An occupied
// socket remains the target, so a miss never silently moves a neighbour.
export function closestChair(units:Unit[],x:number,y:number){
  let best:{table:number;slot:number;distance:number}|undefined;
  for(const t of units){
    const across=direction(rotation(t)),down=direction(rotation(t)+Math.PI/2);
    const local={x:x-t.x,y:y-t.y};
    const dx=dot(local,across),dy=dot(local,down);
    for(const chair of chairLocations(t)){
      const distance=Math.hypot(chair.x-dx,chair.y-dy);
      if(distance<=chairRadius*2&&(!best||distance<best.distance))
        best={table:t.id,slot:chair.slot,distance};
    }
  }
  return best;
}

type Point={x:number;y:number};
type Disk=Point&{radius:number};
const rotation=(u:Unit)=>u.r*Math.PI/180;
const direction=(r:number)=>({x:Math.cos(r),y:Math.sin(r)});
const dot=(a:Point,b:Point)=>a.x*b.x+a.y*b.y;
function footprint(unit:Unit){
  const {kind,width,height}=tableShape(unit);
  const angle=rotation(unit),across=direction(angle),down=direction(angle+Math.PI/2);
  const project=({x,y}:Point,radius:number):Disk=>({radius,
    x:unit.x+x*across.x+y*down.x,y:unit.y+x*across.y+y*down.y});
  const chairs=chairLocations(unit).map(p=>project(p,chairRadius));
  const top=kind==='round'?[project({x:0,y:0},width/2)]:
    [-1,1].flatMap(x=>[-1,1].map(y=>project({x:x*width/2,y:y*height/2},0)));
  const points=[...chairs,...top];
  return {points,chairs,axes:[across,down],extent:Math.max(...points.map(p=>Math.hypot(p.x-unit.x,p.y-unit.y)+p.radius))};
}

function overlaps(a:ReturnType<typeof footprint>,b:ReturnType<typeof footprint>,direction:Point){
  const range=(points:Disk[],axis:Point)=>[Math.min(...points.map(p=>dot(p,axis)-p.radius)),
    Math.max(...points.map(p=>dot(p,axis)+p.radius))];
  // A separating axis establishes clearance. Include rotated table edges,
  // the direction between centres and the outer chair sockets.
  const axes=[direction,...a.axes,...b.axes];
  for(const shape of [a,b])for(const p of shape.chairs){
    const x=p.x-shape.points[shape.chairs.length].x,y=p.y-shape.points[shape.chairs.length].y;
    axes.push({x,y});
  }
  return !axes.some(axis=>{
    const [lo,hi]=range(a.points,axis),[otherLo,otherHi]=range(b.points,axis);
    return hi<otherLo||otherHi<lo;
  });
}

export function footprintProblem(unit:Unit,units:Unit[],center:number){
  if(unit.shape&&!validShape(unit.shape))return 'Check the table shape and dimensions.';
  const shape=footprint(unit);
  if(unit.shape){
    const tooClose=shape.chairs.some((a,i)=>shape.chairs.slice(i+1).some(b=>Math.hypot(a.x-b.x,a.y-b.y)<2*chairRadius));
    if(tooClose)return 'Leave space between the chairs.';
    const [inside,outside]=unit.zone==='royal-booths'?[350,427]:unit.zone==='middle-ring'?[272,350]:[94,272];
    const radial=direction(Math.atan2(unit.y-center,unit.x-center));
    if(shape.points.some(({x,y,radius:r})=>unit.zone==='royal-balcony'?
      x-r<886||x+r>1006||!(y-r>=107&&y+r<=331||y-r>=559&&y+r<=783):
      Math.abs(y-center)<24+r||(y-center)*(unit.y-center)<0||Math.hypot(x-center,y-center)+r>outside||
      dot({x:x-center,y:y-center},radial)-r<inside))return 'Keep the full table and chairs inside their zone and clear of the aisles.';
  }
  for(const t of units){
    if(t.id===unit.id||t.kind||!unit.shape&&!t.shape)continue;
    const other=footprint(t),x=t.x-unit.x,y=t.y-unit.y;
    if(Math.hypot(x,y)<=shape.extent+other.extent&&overlaps(shape,other,{x,y}))
      return 'Leave room for the chairs at table '+t.code+'.';
  }
  return '';
}
