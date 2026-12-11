/**
 * @fileoverview Looker bundle entrypoint for `ibcs_timeseries`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsTimeSeriesPlugin} from './plugin';

registerLookerPlugin(ibcsTimeSeriesPlugin);
