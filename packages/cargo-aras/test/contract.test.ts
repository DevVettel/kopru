import { runCargoProviderContract } from '@kopru/core/testing';
import { aras } from '../src/index.js';
import { mockConfig, shipmentInput } from './fixtures.js';

runCargoProviderContract({
  createProvider: () => aras(mockConfig()),
  fixtures: {
    shipment: shipmentInput('KOPRU-CONTRACT'),
    missingShipment: { referenceId: 'KOPRU-MISSING' },
  },
});
