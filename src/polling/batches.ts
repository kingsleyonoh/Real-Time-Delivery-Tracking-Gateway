export type ActiveShipmentForPolling = {
  id: string;
  trackingNumber: string;
};

export type BatchActiveShipmentsOptions = {
  batchSize?: number;
};

const defaultBatchSize = 10;

export function batchActiveShipments<TShipment extends ActiveShipmentForPolling>(
  shipments: readonly TShipment[],
  options: BatchActiveShipmentsOptions = {}
): TShipment[][] {
  const batchSize = options.batchSize ?? defaultBatchSize;
  validateBatchSize(batchSize);

  const batches: TShipment[][] = [];
  for (let index = 0; index < shipments.length; index += batchSize) {
    batches.push(shipments.slice(index, index + batchSize));
  }

  return batches;
}

function validateBatchSize(batchSize: number): void {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new RangeError("batchSize must be a positive integer");
  }
}
