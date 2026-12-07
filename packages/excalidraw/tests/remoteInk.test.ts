import { describe, expect, it } from 'vitest';
import type { ExcalidrawFreeDrawElement } from '@excalidraw/element/types';
import { API } from './helpers/api';
import { pointFrom, type LocalPoint } from '@excalidraw/math';
import { markRemoteInk, visibleRemoteInk } from '../renderer/remoteInk';

const stroke=(xs:number[],nonce:number)=>({
  ...API.createElement({type:'freedraw',id:'ink',points:xs.map(x=>pointFrom<LocalPoint>(x,0))}),
  version:nonce,versionNonce:nonce,pressures:xs.map(x=>x/10),
});

describe('received freehand ink',()=>{
  it('reveals real segments and pressure without modifying the authoritative element',()=>{
    const prev=stroke([0,1],1),next=stroke([0,1,2,3,4],2);
    markRemoteInk(prev,next,1000);
    const view=visibleRemoteInk(next,1050) as ExcalidrawFreeDrawElement;
    expect(view.points).toEqual([[0,0],[1,0],[2,0],[2.5,0]]);
    expect(view.pressures).toEqual([0,.1,.2,.25]);expect(next.points.length).toBe(5);
    expect(visibleRemoteInk(next,1100)).toBe(next);
  });
  it('continues from the visible tail when a newer packet arrives mid-frame',()=>{
    const a=stroke([0,1],1),b=stroke([0,1,2,3,4],2),c=stroke([0,1,2,3,4,5],3);
    markRemoteInk(a,b,0);markRemoteInk(b,c,50);
    expect((visibleRemoteInk(c,50) as ExcalidrawFreeDrawElement).points).toEqual((visibleRemoteInk(b,50) as ExcalidrawFreeDrawElement).points);
  });
  it('keeps painting across a burst instead of treating simultaneous packets as a fast link',()=>{
    const a=stroke([0,1],1),b=stroke([0,1,2],2),c=stroke([0,1,2,3,4],3),d=stroke([0,1,2,3,4,5],4);
    markRemoteInk(a,b,0);markRemoteInk(b,c,300);markRemoteInk(c,d,301);
    expect(visibleRemoteInk(d,450)).not.toBe(d);
    expect(visibleRemoteInk(d,601)).toBe(d);
  });
  it('starts small live strokes progressively and settles promptly on the final packet',()=>{
    const a=stroke([0,1,2,3],1),b=stroke([0,1,2,3,4,5],2);
    markRemoteInk(undefined,a,0,'ink');
    expect((visibleRemoteInk(a,0) as ExcalidrawFreeDrawElement).points).toEqual([[0,0]]);
    markRemoteInk(a,b,200,null);expect(visibleRemoteInk(b,266)).toBe(b);
  });
  it('renders new elements, rewritten paths and large catch-ups immediately',()=>{
    const a=stroke([0,1],1),b=stroke([0,9,10],2),c=stroke(Array.from({length:180},(_,i)=>i),3);
    markRemoteInk(undefined,a,0);markRemoteInk(a,b,0);markRemoteInk(a,c,0);
    for(const el of [a,b,c])expect(visibleRemoteInk(el,10)).toBe(el);
  });
});
