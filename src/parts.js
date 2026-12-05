// 制作说明描述源模型中的建模与表面处理。实体制造工艺未记录。
const wheel = (position) => [
  `The ${position} wheel, with an outer surface that contacts the track.`,
  'The CAD mesh uses orange materials for the rim and barrel.',
  'It rotates on the axle so the car can roll along the track.',
];
const cover = (position) => [
  `The round cover on the outside of the ${position} wheel.`,
  'The CAD mesh carries a burgundy finish and the Dragon Dance flame graphic.',
  'It covers the exposed hub and displays the team design.',
];
export const descriptions = {
  shell: [
    'The central body houses the cockpit and gas cartridge.',
    'The CAD shell has team graphics on top and along both sides, with an orange paint finish.',
    'It connects the main components and gives the car its shape.',
  ],
  nose: [
    'The nose cone and front wing sit at the front of the car.',
    'The CAD mesh has an orange shell, graphite inner surfaces, and front-wing graphics.',
    'It shapes the nose and directs airflow to the sides and underneath.',
  ],
  tail: [
    'The rear wing spans the top of the tail.',
    'The CAD mesh carries sponsor markings and thin stripes over the orange finish.',
    'It guides airflow around the tail and displays the team graphics.',
  ],
  'rear-wheel-l': wheel('left rear'),
  'rear-wheel-r': wheel('right rear'),
  'front-wheel-l': wheel('left front'),
  'front-wheel-r': wheel('right front'),
  'rear-cap-l': cover('left rear'),
  'rear-cap-r': cover('right rear'),
  'front-cap-l': cover('left front'),
  'front-cap-r': cover('right front'),
  'front-axle': [
    'The transverse axle and wheel carriers at the front of the car.',
    'The imported CAD assembly uses finishes ranging from black to orange.',
    'It locates the front wheels and sets their spacing.',
  ],
  'rear-axle': [
    'The transverse axle and wheel carriers at the rear of the car.',
    'The imported CAD assembly uses finishes ranging from black to orange.',
    'It keeps the rear wheels aligned on a common axis.',
  ],
  helmet: [
    'A driver helmet sits above the cockpit.',
    'The CAD mesh uses a silver shell and a dark visor.',
    'It shows where the driver sits in a formula-style car.',
  ],
  halo: [
    'The halo surrounds the helmet above the cockpit.',
    'The CAD assembly uses satin graphite for the halo and a dark finish inside the cockpit.',
    'It represents the cockpit and head protection structure of a formula-style car.',
  ],
  tether: [
    'A small guide loop under the car for the track tether line.',
    'The imported CAD mesh uses finishes ranging from black to steel.',
    'The tether line limits sideways movement on the track.',
  ],
  co2: [
    'The CO₂ cartridge sits at the rear of the car.',
    'The supplied STL mesh was scaled from millimeters to meters and given a matte nickel finish.',
    'It releases compressed gas to propel the car forward.',
  ],
};
