/**
 * @fileoverview Looker bundle entrypoint for `ibcs_table`.
 */

import {registerLookerPlugin} from '../ibcs-core/index';
import {ibcsTablePlugin} from './plugin';

registerLookerPlugin(ibcsTablePlugin);
