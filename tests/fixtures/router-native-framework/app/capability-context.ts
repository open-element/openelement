import { createContext } from '@openelement/element';

export const ITEM_LABEL = createContext<string>(Symbol('item-label'), 'No label');
