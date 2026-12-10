import { z } from 'zod';

/** Aras Kargo test ortamının kök adresi. */
export const ARAS_TEST_BASE_URL = 'https://customerservicestest.araskargo.com.tr/arascargoservice';

/** Aras Kargo canlı ortamının kök adresi. */
export const ARAS_PRODUCTION_BASE_URL = 'https://customerws.araskargo.com.tr';

/** Sipariş web servisinin (`arascargoservice.asmx`) kök adrese göre yolu. */
export const ARAS_SERVICE_PATH = '/arascargoservice.asmx';

/** Aras Kargo sağlayıcı konfigürasyonu şeması. */
export const ArasConfigSchema = z
  .object({
    /** Web servis kullanıcı adı (esasweb'deki kullanıcıdan ayrıdır). */
    username: z.string().trim().min(1),
    /** Web servis şifresi. Asla loglanmaz. */
    password: z.string().min(1),
    /**
     * Aras müşteri kodu. Takip sorguları (`GetCargoInfo`, `GetCargoTransaction`) müşteri
     * koduyla yapılır.
     */
    customerCode: z.string().trim().min(1),
    /** `true` ise test ortamı kullanılır. Varsayılan: `false` (canlı). */
    sandbox: z.boolean().default(false),
    /**
     * Kök adresi elle belirler (örn. mock server: `http://127.0.0.1:4010/aras`).
     * Servis yolu bu adrese eklenir. Verilirse `sandbox` yok sayılır.
     */
    baseUrl: z.url({ protocol: /^https?$/ }).optional(),
  })
  .transform(({ baseUrl, sandbox, ...rest }) => {
    const root = (baseUrl ?? (sandbox ? ARAS_TEST_BASE_URL : ARAS_PRODUCTION_BASE_URL)).replace(
      /\/+$/,
      '',
    );
    return { ...rest, endpoint: `${root}${ARAS_SERVICE_PATH}` };
  });

/** Kullanıcının verdiği Aras Kargo konfigürasyonu. */
export type ArasConfigInput = z.input<typeof ArasConfigSchema>;

/** Doğrulanmış ve servis adresi çözümlenmiş Aras Kargo konfigürasyonu. */
export type ArasConfig = z.output<typeof ArasConfigSchema>;
