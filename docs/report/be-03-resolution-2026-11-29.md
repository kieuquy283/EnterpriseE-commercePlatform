# BE-03 — Báo cáo giải quyết duplicate, retry, reservation/cancel/fulfill

- Ngày: 2026-11-29
- Branch: `backend/w2`
- Revision test: working tree tại branch; build Medusa 2.22.7
- Tình trạng: **PARTIAL**

## 1. Kết luận

Đã bổ sung guard payload mismatch cho checkout hoàn tất bằng `Idempotency-Key` và mô hình
`checkout_intent`. Guard không thay thế hoặc bọc database checkout lõi Medusa; nó chạy trước
route hoàn tất cart để chặn intent dùng cho cart/payload khác.

Kiểm thử concurrency BE-03 đã PASS 3/3 trên DB disposable. Evidence mới nằm tại
[docs/report/evidence/be-03-2026-11-29](evidence/be-03-2026-11-29/). Hai evidence lịch sử
22/11 được giữ nguyên và không dùng lại làm evidence cho thay đổi 29/11.

Các mốc:

| Mốc | Trạng thái | Kết luận |
| --- | --- | --- |
| Duplicate cùng cart | PASS | Một Order/Payment effect cho hai complete đồng thời |
| Payload mismatch có cùng intent | PASS | HTTP 409 `checkout_intent_payload_conflict`; không replay payload B |
| Retry sau commit | PASS-SLICE | Replay cùng cart vẫn trả cùng Order; timeout transport chưa thực |
| 20 attempts / 5 units | PASS | 5 accepted, 15 stock conflict, reservation khớp |
| Reservation | PASS-SLICE | Tạo reservation trên checkout; 20/5 được đối chiếu |
| Cancel reservation | PARTIAL | Suite 20/5 cancel các order trong cleanup; chưa có evidence riêng trước/sau cancel |
| Fulfillment | BLOCKED | Checkout không tạo fulfillment; chưa có Staff/Admin route/fixture tạo/ship/deliver thật |
| Lost response transport | BLOCKED | Chưa mô phỏng socket timeout hoặc deadlock worker thực |
| Redis multi-task cloud | BLOCKED | Chưa chạy Redis nhiều task trên cloud |

## 2. Thay đổi implementation

### 2.1. Checkout intent module

Module mới:

- `checkout_intent` lưu `intent_key`, `cart_id`, `payload_hash`, `order_id`, `state`.
- `intent_key` unique để hai request không claim cùng key.
- Migration sinh tự động:
  `apps/backend/src/modules/checkout-intent/migrations/Migration20261129064527.ts`.
- Module đăng ký trong `apps/backend/medusa-config.ts`.

Middleware `/store/carts/:id/complete` nhận header `Idempotency-Key`:

- Không có header: giữ hành vi Medusa core hiện có để tương thích.
- Key 16–128 ký tự: bắt buộc.
- Hash canonical hóa cart ID và request body, không lưu PII/payload thô.
- Cùng key/cùng cart/cùng hash: cho core xử lý hoặc replay.
- Cùng key nhưng cart/hash khác: 409, không chạy core checkout.
- Race tạo record cùng key: tra lookup; mismatch trả 409.

Đây là guard trước side effect, không phải claim/lease đầy đủ cho hai transaction đồng thời.

### 2.2. Order readback

Đã sửa lỗi route customer order từng trả 500 do đọc `auth_context.actor_id` khi request không
có context. Route hiện dùng identity tùy chọn và workflow chỉ cho phép:

- Order có `customer_id`: customer ID phải khớp identity;
- Guest order: không có customer owner và không bị reject chỉ vì thiếu auth;
- Order thuộc customer khác: 404, không tiết lộ resource.

Workflow đọc trạng thái/payment/fulfillment, totals và danh sách items/fulfillments để trả DTO
readback. Phần này vẫn cần chạy lại đầy đủ qua suite checkout trước khi tuyên bố PASS.

## 3. Reservation/cancel/fulfill

### Reservation

Checkout tạo reservation gắn với inventory item, stock location và order line. Evidence
20/5 xác nhận:

- 5 reservation;
- 5 order;
- 5 payment collection/effect;
- reserved quantity tăng đúng 5;
- available quantity còn 0;
- 15 request bị từ chối vì stock conflict.

Không được coi checkout là xuất kho vật lý.

### Cancel

BE-03 cleanup gọi `cancelOrderWorkflow` cho các order accepted trong test 20/5. Evidence mới
chưa tạo snapshot T0/T1/T2 riêng cho cancel, nên không tuyên bố PASS cho release.

Mở checklist còn thiếu:

- Snapshot reservation trước cancel;
- Cancel trước fulfillment qua workflow Medusa;
- Đọc reservation sau cancel;
- Chứng minh không release hai lần;
- Chứng minh available quantity đúng và không âm.

### Fulfill

Checkout hiện giữ `fulfillment_status = not_fulfilled` và không tạo fulfillment. Điều này đã
được viết trong contract nhưng chưa có walkthrough Staff/Admin thực hiện:

- tạo fulfillment;
- partial fulfillment;
- shipped;
- delivered;
- cancel fulfillment;
- tracking thật do carrier cung cấp;
- COD collected theo bằng chứng ngoài hệ thống.

Mọi bước này phải ở BE-05/Staff RBAC sau khi policy được duyệt.

## 4. Kết quả test

```sh
npm run typecheck --workspace=@dtc/backend
npm run build --workspace=@dtc/backend
npm run test:integration:http --workspace=@dtc/backend -- be-03-concurrency.spec.ts
```

Kết quả thực tế:

- Typecheck: PASS.
- Build: PASS; backend và frontend build completed.
- BE-03: PASS, 1 suite / 3 tests.
- Checkout-order: PARTIAL/FAIL; suite 4 tests có 2 PASS, 2 FAIL do customer/guest order readback
  và DTO fulfillment. Không ghép kết quả này thành PASS BE-03.

Evidence BE-03:

- [duplicate-completion.json](evidence/be-03-2026-11-29/duplicate-completion.json)
- [timeout-payload-retry.json](evidence/be-03-2026-11-29/timeout-payload-retry.json)
- [reconciliation.json](evidence/be-03-2026-11-29/reconciliation.json)
- [reconciliation.csv](evidence/be-03-2026-11-29/reconciliation.csv)

## 5. Giới hạn còn mở

1. Intent guard đã cập nhật replay committed và state failed theo response khi triển khai, nhưng chưa có lease atomics/transport lost-response runtime.
2. Chưa có atomic lease/claim database cho concurrent replay cùng intent.
3. Realtime socket timeout chưa chạy; hiện là replay sau commit mô phỏng.
4. Redis/locking multi-task chưa chạy trên cloud.
5. Payment fail/provider ambiguity cần reconciliation riêng.
6. Cancel reservation chưa có artifact T0/T1/T2 riêng.
7. Fulfillment, tracking, COD capture và Staff lifecycle chưa có bằng chứng end-to-end.

## 6. Điều kiện chuyển PARTIAL sang PASS

BE-03 không chuyển toàn bộ sang PASS cho tới khi:

- cùng intent/cùng payload replay đúng;
- khác payload trả 409;
- lost response transport thật được đối chiếu;
- payment fail/timeout không tạo success giả;
- 20/5 chạy lại trên Redis multi-task/cloud;
- cancel trước fulfillment đối chiếu reservation T0/T1/T2;
- fulfill/cancel/ship/deliver có actor/role/audit và stock readback;
- checkout-order readback suite đạt 4/4.
