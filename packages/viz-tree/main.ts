/**
 * @fileoverview Looker bundle entrypoint for `ibcs_tree`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsTreePlugin} from './plugin';

registerLookerPlugin(ibcsTreePlugin);
