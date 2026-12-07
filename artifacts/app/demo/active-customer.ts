// O seletor da operação da demo contém somente a empresa da apresentação.
export * from "../src/lib/active-customer";
import { activeCustomerOptions as registeredCustomers } from "../src/lib/active-customer";
import { CUSTOMER, demoProfile } from "./data";

export function activeCustomerOptions() {
  return registeredCustomers([demoProfile]).filter((customer) => customer.code === CUSTOMER);
}
