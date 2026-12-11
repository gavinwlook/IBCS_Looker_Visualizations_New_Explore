/**
 * @fileoverview Looker bundle entrypoint for `ibcs_line`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsLinePlugin} from './plugin';

registerLookerPlugin(ibcsLinePlugin);
