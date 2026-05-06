import { describe, expect, it } from "vitest";
import {
  parseCreateShipmentBody,
  parseListShipmentsQuery
} from "@/api/shipments.validation.js";

describe("shipments API validation", () => {
  it("accepts carrier-specific tracking number formats", () => {
    expect(parseCreateShipmentBody({ tracking_number: "DHL1234567", carrier: "dhl" })).toEqual({
      trackingNumber: "DHL1234567",
      carrier: "dhl",
      metadata: {}
    });
    expect(parseCreateShipmentBody({ tracking_number: "12345678901", carrier: "dpd" })).toEqual({
      trackingNumber: "12345678901",
      carrier: "dpd",
      metadata: {}
    });
    expect(parseCreateShipmentBody({ tracking_number: "GLS12345", carrier: "gls" })).toEqual({
      trackingNumber: "GLS12345",
      carrier: "gls",
      metadata: {}
    });
  });

  it("rejects invalid tracking number formats with carrier-specific rules", () => {
    expect(() => parseCreateShipmentBody({ tracking_number: "bad-number", carrier: "dhl" }))
      .toThrow("Invalid tracking number format for carrier DHL");
    expect(() => parseCreateShipmentBody({ tracking_number: "DPD123", carrier: "dpd" }))
      .toThrow("Invalid tracking number format for carrier DPD");
    expect(() => parseCreateShipmentBody({ tracking_number: "short", carrier: "gls" }))
      .toThrow("Invalid tracking number format for carrier GLS");
  });

  it("parses default list pagination and filters", () => {
    expect(parseListShipmentsQuery({ carrier: "dhl", status: "registered" })).toMatchObject({
      carrier: "dhl",
      status: "registered",
      pageSize: 25
    });
  });

  it("rejects invalid list filters", () => {
    expect(() => parseListShipmentsQuery({ carrier: "ups" })).toThrow("Invalid shipment filters");
    expect(() => parseListShipmentsQuery({ page_size: "101" })).toThrow("Invalid shipment filters");
    expect(() => parseListShipmentsQuery({ created_before: "not-a-date" }))
      .toThrow("Invalid shipment filters");
  });
});
