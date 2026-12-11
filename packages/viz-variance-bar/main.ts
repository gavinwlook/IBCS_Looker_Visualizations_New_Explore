/**
 * @fileoverview Looker bundle entrypoint for `ibcs_variance_bar`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsVarianceBarPlugin} from './plugin';

registerLookerPlugin(ibcsVarianceBarPlugin);
