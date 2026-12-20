export function mixedPacing(targetDutyFraction=1){
  if(!Number.isFinite(targetDutyFraction)||targetDutyFraction<0.1||targetDutyFraction>1)
    throw RangeError('targetDutyFraction must be in [0.1, 1]');
  const telemetry={targetDutyFraction,deviceWideCap:false,tiles:0,computeMilliseconds:0,cooldownMilliseconds:0,yieldMilliseconds:0};
  return {
    telemetry,
    async afterTile(elapsed){
      const gap=elapsed*(1/targetDutyFraction-1);
      telemetry.tiles++;
      telemetry.computeMilliseconds+=elapsed;
      telemetry.cooldownMilliseconds+=gap;
      const start=performance.now();
      await new Promise(resolve=>setTimeout(resolve,gap));
      telemetry.yieldMilliseconds+=performance.now()-start;
    }
  };
}
