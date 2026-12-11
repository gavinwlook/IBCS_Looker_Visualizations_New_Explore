/**
 * @fileoverview Looker bundle entrypoint for `ibcs_waterfall`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsWaterfallPlugin} from './plugin';

registerLookerPlugin(ibcsWaterfallPlugin);
