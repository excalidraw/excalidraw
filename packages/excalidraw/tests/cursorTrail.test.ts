import {describe,expect,it} from 'vitest';
import {CursorTrail,validTrail} from '../renderer/cursorTrail';

describe('encrypted cursor sample window',()=>{
  it('bounds count and age and separates gestures',()=>{
    const trail=new CursorTrail();for(let i=0;i<16;i++)trail.append(i,i,'up',i*20);
    const last=trail.append(16,16,'up',320);expect(last).toHaveLength(10);expect(validTrail(last,16,16)).toBe(true);
    expect(trail.append(17,18,'up',800)).toEqual([[800,17,18]]);
    expect(trail.append(22,30,'down',820)).toEqual([[820,22,30]]);
    trail.reset();expect(trail.append(1,2,'down',860)).toEqual([[860,1,2]]);
  });
  it('rejects malformed, reversed, mismatched, oversized or stale trails',()=>{
    for(const candidate of [null, [[10,1,2],[5,1,2]], [[0,Infinity,2]], [[5,9,9]], [[0,1,2],[600,1,2]], Array(11).fill([0,1,2])]){
      expect(validTrail(candidate,1,2)).toBe(false);
    }
  });
});
