import {describe,expect,it} from 'vitest';
import {RemoteCursorPlayback} from '../renderer/remoteCursorPlayback';

const pointXY=(x:number,y:number)=>({x,y});
const point=(x:number,y=0)=>({x,y,tool:'pointer'});
describe('remote cursor presentation',()=>{
  it('places the first point immediately, retargets in flight from the displayed point and stops exactly at the endpoint',()=>{
    const m=new RemoteCursorPlayback();m.accept('a',point(0),'up',1,0);
    expect(m.movingPosition('a',0)).toBeNull();m.accept('a',point(100),'up',1,100);
    expect(m.movingPosition('a',150)).toEqual({x:50,y:0});m.accept('a',point(180),'up',1,150);
    expect(m.movingPosition('a',150)).toEqual({x:50,y:0});m.accept('a',point(180),'up',1,200);
    expect(m.movingPosition('a',220)?.x).toBeLessThanOrEqual(180);expect(m.movingPosition('a',370)).toBeNull();
  });
  it('glides across a single endpoint update after rest, but snaps on click or tool change',()=>{
    const m=new RemoteCursorPlayback();m.accept('a',point(8),'up',1,0);m.accept('a',point(968),'up',1,3000);
    expect(m.movingPosition('a',3000)).toEqual(pointXY(8,0));
    expect(m.movingPosition('a',3048)).toEqual(pointXY(488,0));
    expect(m.movingPosition('a',3096)).toBeNull();
    m.accept('a',point(200),'down',1,3100);expect(m.movingPosition('a',3100)).toBeNull();
    m.accept('a',{...point(240),tool:'laser'},'down',1,3140);expect(m.movingPosition('a',3140)).toBeNull();
  });
  it('takes received corners and reversals even when a packet ends where it started',()=>{
    const m=new RemoteCursorPlayback();
    m.accept('a',{...point(0),trail:[[0,0,0]]},'up',1,0);
    m.accept('a',{...point(0),trail:[[0,0,0],[25,10,0],[50,10,10],[75,0,10],[100,0,0]]},'up',1,100);
    expect(m.movingPosition('a',125)).toEqual(pointXY(10,0));
    expect(m.movingPosition('a',150)).toEqual(pointXY(10,10));
    expect(m.movingPosition('a',175)).toEqual(pointXY(0,10));
    expect(m.movingPosition('a',200)).toBeNull();
  });
  it('does not rewind on overlapping trails and settles promptly on a quiet sender',()=>{
    const m=new RemoteCursorPlayback();
    m.accept('a',{...point(0),trail:[[0,0,0]]},'up',1,0);
    m.accept('a',{...point(20),trail:[[0,0,0],[50,5,15],[100,20,0]]},'up',1,100);
    const shown=m.movingPosition('a',150);
    m.accept('a',{...point(30),settling:true,trail:[[50,5,15],[100,20,0],[150,30,0]]},'up',1,150);
    expect(m.movingPosition('a',150)).toEqual(shown);
    expect(m.movingPosition('a',196)?.x).toBeGreaterThan(20);
    expect(m.movingPosition('a',206)).toBeNull();
  });
  it('preserves curved motion from sparse live packets instead of cutting straight to the endpoint',()=>{
    const m=new RemoteCursorPlayback();
    m.accept('a',{...point(0),trail:[[0,0,0]]},'up',1,0);
    m.accept('a',{...point(80,0),trail:[[0,0,0],[70,24,36],[140,56,-28],[210,80,0]]},'up',1,210);
    const a=m.movingPosition('a',250), b=m.movingPosition('a',290), c=m.movingPosition('a',330);
    expect(a && a.y).toBeGreaterThan(0);
    expect(b && b.y).toBeLessThan(0);
    expect(c && c.x).toBeLessThanOrEqual(80);
    expect(m.movingPosition('a',360)).toBeNull();
  });
  it('uses received samples on a fast sweep and bridges directly across a discontinuity',()=>{
    const m=new RemoteCursorPlayback();
    m.accept('a',{...point(0),trail:[[0,0,0]]},'up',1,0);
    m.accept('a',{...point(900),trail:[[25,225,80],[50,450,120],[75,675,80],[100,900,0]]},'up',1,100);
    expect(m.movingPosition('a',125)).toEqual(pointXY(225,80));
    expect(m.movingPosition('a',175)).toEqual(pointXY(675,80));
    expect(m.movingPosition('a',200)).toBeNull();
    m.accept('a',{...point(5),trail:[[125,10,5],[150,5,0]]},'up',1,210);
    expect(m.movingPosition('a',258)).toEqual(pointXY(452.5,0));
  });
  it('tracks independent participants, drops departed peers, and bridges a zoomed-in hover jump',()=>{
    const m=new RemoteCursorPlayback();for(const id of ['a','b']){m.accept(id,point(4),'up',1,0);m.accept(id,point(44),'up',1,100);}
    m.retain(id=>id==='b');expect(m.movingPosition('a',110)).toBeNull();expect(m.movingPosition('b',110)).not.toBeNull();
    m.accept('b',point(190),'up',4,120);expect(m.movingPosition('b',168)?.x).toBeCloseTo(101);
  });
});
