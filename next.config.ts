import type { NextConfig } from "next";

const allowedDevOrigins = process.env.NEXT_ALLOWED_DEV_ORIGINS
  ?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  ...(allowedDevOrigins?.length ? { allowedDevOrigins } : {}),
  async headers() {
    const browserSecurityHeaders = [
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "Permissions-Policy", value: "camera=(self), geolocation=(), microphone=()" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
    ];
    const privateNoStoreHeaders = [
      { key: "Cache-Control", value: "private, no-store, max-age=0" },
    ];

    return [
      { source: "/:path*", headers: browserSecurityHeaders },
      { source: "/admin/:path*", headers: privateNoStoreHeaders },
      { source: "/find-booking", headers: privateNoStoreHeaders },
      { source: "/verify", headers: [...privateNoStoreHeaders, { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
      { source: "/admin/verification-preview", headers: [...privateNoStoreHeaders, { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }] },
      { source: "/documents", headers: [...privateNoStoreHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/api/booking-documents", headers: [...privateNoStoreHeaders, { key: "Referrer-Policy", value: "no-referrer" }] },
      { source: "/payment/:path*", headers: privateNoStoreHeaders },
      { source: "/ticket/:path*", headers: privateNoStoreHeaders },
      { source: "/api/admin/:path*", headers: privateNoStoreHeaders },
      { source: "/api/find-booking", headers: privateNoStoreHeaders },
      { source: "/api/payment-links/:path*", headers: privateNoStoreHeaders },
      { source: "/api/payfast/:path*", headers: privateNoStoreHeaders },
      { source: "/api/tickets/:path*", headers: privateNoStoreHeaders },
      ...["/api/verify", "/api/scam-reports", "/api/admin/scam-reports/:path*", "/api/admin/verification-preview", "/api/admin/verification-preview/:path*", "/api/admin/verification-module"].map(source => ({ source, headers: [
        ...privateNoStoreHeaders, { key: "Referrer-Policy", value: "no-referrer" }, { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
      ] })),
    ];
  },
  outputFileTracingIncludes: {
    "/api/admin/verification-preview/resources": ["private/verification-preview/*"],
    "/api/booking-documents": ["public/brand/wax-seal.png"],
    "/api/admin/tickets/[reference]/download-all": [
      "public/brand/tickets/*",
    ],
    "/api/admin/analytics/daily": [
      "src/templates/Zingara_Daily_Analytics_Master_Template.xlsx",
    ],
    "/api/admin/analytics/table-plan": [
      "src/templates/Zingara_Table_Plan_Master_Template.xlsx",
    ],
    "/api/tickets/[reference]/apple-wallet": [
      "src/templates/apple-wallet/*.png",
    ],
    "/api/apple-wallet/v1/passes/[passTypeIdentifier]/[serialNumber]": [
      "src/templates/apple-wallet/*.png",
    ],
  },
  poweredByHeader: false,
  reactCompiler: true,
  serverExternalPackages: [
    "@napi-rs/canvas",
    "exceljs",
    "passkit-generator",
    "pdf-parse",
  ],
};

export default nextConfig;
