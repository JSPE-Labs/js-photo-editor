// The shared policy owns device admission; this module only binds the fixed Web producer.
import {configureAdmission as configureLegacy} from './web-nr-client.mjs';
import {configureAdmission as configureMixed} from './web-nr-mixed-client.mjs';
const admission=()=>{
  const policy=globalThis.ACSDefaultPolicy,collector=globalThis.ACSDeviceInfo;
  if(typeof policy?.ainrEligibility!=='function'||typeof collector?.collect!=='function')return {verdict:'UNKNOWN',eligible:false,reason:'shared-device-policy-unavailable',physicalVerified:false};
  const result=policy.ainrEligibility(collector.collect(globalThis.navigator||{}));
  return {verdict:result.hardwareVerdict,eligible:result.eligible,reason:result.reason,source:'shared-ainr-eligibility',physicalVerified:false};
};
configureLegacy(admission);
configureMixed(admission);
