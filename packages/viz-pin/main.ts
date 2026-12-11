/**
 * @fileoverview Looker bundle entrypoint for `ibcs_pin_chart`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsPinPlugin} from './plugin';

registerLookerPlugin(ibcsPinPlugin);
