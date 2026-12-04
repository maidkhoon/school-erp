# FTAS School ERP Mobile (React Native / Expo)

Expo TypeScript companion app for **Teachers** (offline-capable daily attendance queue) and **Parents** (UPI / Razorpay fee checkout & live bus tracking), sharing API contracts from `../shared/`.

## Features
- **Shared Contracts**: Imports typed models and fetch client directly from [`../shared/types.ts`](../shared/types.ts) and [`../shared/apiClient.ts`](../shared/apiClient.ts).
- **Expo Push Notifications (FCM / APNs)**: Configured in [`app.json`](./app.json) and [`src/notifications.ts`](./src/notifications.ts), registering tokens via `POST /api/auth/push-token`.
- **Teacher Offline Attendance**: [`src/offlineQueue.ts`](./src/offlineQueue.ts) caches classes and daily rosters in `AsyncStorage` and queues attendance marks when offline, syncing automatically via **Sync now**.
- **Parent UPI / Razorpay Fee Checkout**: [`src/screens/ParentFeesScreen.tsx`](./src/screens/ParentFeesScreen.tsx) creates orders via `POST /api/parent/children/:id/fees/order`, opens Razorpay Checkout (with `method: { upi: true }`), verifies via `POST /api/parent/children/:id/fees/verify`, and links live bus GPS coordinates.

## Local Setup
```bash
cd mobile
npm install
EXPO_PUBLIC_API_URL=http://YOUR_LAN_IP:4000/api npx expo start
```

For Android FCM notifications in production builds:
1. Download `google-services.json` from Firebase Console (package `in.ftas.schoolerp`) into `mobile/google-services.json`.
2. Configure EAS (`npx eas init`) and run `eas build --platform android`.
