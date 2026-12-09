import React from 'react';

// Keep hit boxes in the resting layout so a card sliding under the pointer cannot retarget the drop.
export function restingCardCenters(container:HTMLElement) {
  const top=container.getBoundingClientRect().top;
  return Array.from(container.querySelectorAll<HTMLElement>('[data-idea],[data-slim-idea]'))
    .filter(el=>el.getClientRects().length)
    .map(el=>{
      const rect=el.getBoundingClientRect();
      return {id:el.dataset.idea??el.dataset.slimIdea,center:rect.top-top+rect.height/2};
    });
}

type StackProps={layout:string; opening:boolean; className:string; children:React.ReactNode};
type Positions=Map<HTMLElement,number>;

export class CardStack extends React.Component<StackProps> {
  private stack=React.createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(prev:StackProps):Positions|null {
    if(prev.layout===this.props.layout || matchMedia('(prefers-reduced-motion: reduce)').matches) return null;
    return new Map(Array.from(this.stack.current.querySelectorAll<HTMLElement>('[data-idea],[data-slim-idea]'),
      el=>[el,el.getBoundingClientRect().top]));
  }

  componentDidUpdate(_prev:StackProps,_state:unknown,positions:Positions|null) {
    if(!positions) return;
    for(const [el,previous] of positions) {
      if(!el.isConnected) continue;
      for(const animation of el.getAnimations()) if(animation.id==='card-placement') animation.cancel();
      const dy=previous-el.getBoundingClientRect().top;
      if(Math.abs(dy)<1) continue;
      const slide=el.animate([{translate:'0 '+dy+'px'},{translate:'0 0'}],
        {duration:165,easing:'cubic-bezier(.2,.72,.22,1)'});
      slide.id='card-placement';
    }
  }

  render() {
    return <div ref={this.stack} className={this.props.className} data-opening-slot={this.props.opening||undefined}>
      {this.props.children}
    </div>;
  }
}
