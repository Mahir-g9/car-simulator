export const CAR_CATALOG = {
  default: {
    id:"default", name:"Default", icon:"fa-car-side",
    base:{ topSpeed:42, accel:28, grip:7.5, driftGrip:2.4, turnRate:2.15, driftTurn:2.65, spring:1.0, suspension:1.0, nitro:1.0 }
  },
  hatch: {
    id:"hatch", name:"Hatch", icon:"fa-car",
    base:{ topSpeed:38, accel:30, grip:9.0, driftGrip:2.8, turnRate:2.35, driftTurn:2.75, spring:1.1, suspension:1.2, nitro:1.0 }
  },
  drift: {
    id:"drift", name:"Drift Spec", icon:"fa-car-rear",
    base:{ topSpeed:44, accel:26, grip:5.2, driftGrip:1.8, turnRate:2.25, driftTurn:3.1, spring:0.85, suspension:0.9, nitro:1.1 }
  }
};
export const UPGRADE_KEYS = [
  { key:"topSpeed", label:"Top Speed", unit:"m/s", step:3, max:12, cost:5 },
  { key:"accel", label:"Acceleration", unit:"", step:3, max:12, cost:5 },
  { key:"grip", label:"Tire Grip", unit:"", step:1, max:4, cost:4 },
  { key:"turnRate", label:"Steering Response", unit:"", step:0.2, max:1.0, cost:4 },
  { key:"spring", label:"Spring Stiffness", unit:"", step:0.1, max:0.5, cost:6 },
  { key:"suspension", label:"Suspension Travel", unit:"", step:0.1, max:0.5, cost:6 },
  { key:"nitro", label:"Nitro Capacity", unit:"", step:0.15, max:0.6, cost:8 }
];
export function getCarStats(carId, upgrades = {}){
  const base = (CAR_CATALOG[carId] || CAR_CATALOG.default).base;
  const stats = { ...base };
  for (const def of UPGRADE_KEYS){
    const lvl = upgrades[def.key] || 0;
    if (lvl > 0) stats[def.key] = +(stats[def.key] + lvl * def.step).toFixed(2);
  }
  return stats;
}
