import { model as extension_8c4ebf103559 } from './extensions/spatial_incline/model.ts';
import { model as extension_effc178f8540 } from './extensions/spherical_pendulum/model.ts';
import { model as extension_8c6744ef4602 } from './extensions/spatial_springs/model.ts';
import { model as extension_83ab9ec826f8 } from './extensions/spatial_projectile/model.ts';
import { model as extension_5bff9a69e95c } from './extensions/incline_friction/model.ts';
import { model as extension_1ada807fae34 } from './extensions/small_angle_pendulum/model.ts';
import type { Model } from './model.ts';

export interface Extension {
  model: Model;
  acceptance: string | null;
}

export const extensions: Extension[] = [
  { model: extension_8c4ebf103559, acceptance: 'a47bcedfabca0c3ebc25fb02619d6db3c0cfad257077e5183ddbb2e9801fcf0c' }, // spatial_incline
  { model: extension_effc178f8540, acceptance: '4cac564cf01ed262ef12c1d7fd2c98f98d0f3b735002b84440697c3214e824e7' }, // spherical_pendulum
  { model: extension_8c6744ef4602, acceptance: 'f676dd2f08be088255e6b11f976faad1b152651f49f33b64ad0533648ed6f7ba' }, // spatial_springs
  { model: extension_83ab9ec826f8, acceptance: 'cc975e08c86db45101b54ee217bad4fcd75b260e40ee936988d0b5880946cacd' }, // spatial_projectile
  { model: extension_5bff9a69e95c, acceptance: '677400655beb5fd981f7ccc158cc18205c691a02097b2cf7381c6d7d2ac8e4dc' }, // incline_friction
  { model: extension_1ada807fae34, acceptance: 'a610f89a1a3e09c3b219d407d6aece3c6154f68051640c7b84b18b8aa03bb6f2' }, // small_angle_pendulum
];
