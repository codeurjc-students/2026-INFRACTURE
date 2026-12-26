import { apiFetch } from "~/shared/api/api-fetch";
import type { PageDTO } from "~/shared/model/PageDTO";
import type { ComponentTemplateDTO } from "../model/ComponentTemplateDTO";
import type { ComponentTypeContractDTO } from "../model/ComponentTypeContractDTO";

const API_PATH = "/api/v1/component-templates";
const CONTRACTS_PATH = "/api/v1/component-contracts";

// One page of the catalogue. The editor passes a size to get every template in one request.
export function getComponentTemplates(
  page = 0,
  size?: number,
): Promise<PageDTO<ComponentTemplateDTO>> {
  const query = size === undefined ? "" : `&size=${size}`;
  return apiFetch<PageDTO<ComponentTemplateDTO>>(
    `${API_PATH}?page=${page}${query}`,
  );
}

let cachedContracts: Promise<ComponentTypeContractDTO[]> | null = null;

// Every recognized component type contract, independent of whether a template is currently enabled.
// Contracts are static for a backend build, so keep the resolved promise for the session.
export function getComponentContracts(): Promise<ComponentTypeContractDTO[]> {
  if (!cachedContracts) {
    cachedContracts = apiFetch<ComponentTypeContractDTO[]>(
      CONTRACTS_PATH,
    ).catch((error) => {
      cachedContracts = null;
      throw error;
    });
  }
  return cachedContracts;
}
