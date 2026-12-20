// Native client rectangles use physical pixels; DOM events use each view's CSS viewport.
export function mapClientPoint(point, source, destination, sourceView, destinationView) {
  const physicalX=source.innerX+point.clientX*source.innerWidth/sourceView.innerWidth;
  const physicalY=source.innerY+point.clientY*source.innerHeight/sourceView.innerHeight;
  return {clientX:(physicalX-destination.innerX)*destinationView.innerWidth/destination.innerWidth,
    clientY:(physicalY-destination.innerY)*destinationView.innerHeight/destination.innerHeight};
}
