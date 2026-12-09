import type { DisciplineCategory, DisciplineSeverity } from '@/lib/disciplineService';

export type RegulationGroup = 1 | 2 | 3;
export type RegulationScope = 'ktx' | 'site' | 'both';

export interface RegulationSituation {
  num: number;
  text: string;
  isKtx?: boolean;
}

export interface RegulationArticle {
  id: string; // e.g. "N1-STT1"
  group: RegulationGroup;
  stt: number;
  title: string;
  crossGroupLabel?: string;
  scope: RegulationScope;
  defaultCategory: DisciplineCategory;
  defaultSeverity: DisciplineSeverity;
  suggestBlacklist?: boolean;
  firstOffensePenalty: string;
  repeatOffensePenalty: string;
  notes: string[];
  penalties: string[];
  situations: RegulationSituation[];
}

export const INTERNAL_REGULATION_PDF_URL = '/assets/aistudio/Quy___nh_NBC_6a8946b4.pdf';

export const REGULATION_GROUP_META: Record<
  RegulationGroup,
  {
    name: string;
    shortName: string;
    subtitle: string;
    actionBadge: string;
    tone: 'rose' | 'amber' | 'blue';
  }
> = {
  1: {
    name: 'Nhóm 1 — Lỗi đặc biệt nghiêm trọng',
    shortName: 'Nhóm 1',
    subtitle: 'Làm 1 lần cũng có thể bị SA THẢI. Trộm cắp, gian lận, đánh nhau, ma túy, chống lệnh, quấy rối, làm lộ thông tin…',
    actionBadge: 'Xử lý: Sa thải / Trừ 100% thưởng YTCLCV',
    tone: 'rose',
  },
  2: {
    name: 'Nhóm 2 — Lỗi lớn',
    shortName: 'Nhóm 2',
    subtitle: 'Trừ thưởng 500.000đ – 1.000.000đ, chậm tăng lương tối đa 6 tháng. Tái phạm có thể bị SA THẢI.',
    actionBadge: 'Xử lý: Trừ thưởng, chậm tăng lương',
    tone: 'amber',
  },
  3: {
    name: 'Nhóm 3 — Lỗi nhỏ',
    shortName: 'Nhóm 3',
    subtitle: 'Lần đầu: NHẮC NHỞ. Tái phạm: trừ thưởng 100.000đ/lần. Lặp lại 3 lần/tháng: chậm tăng lương.',
    actionBadge: 'Xử lý: Nhắc nhở → Trừ thưởng',
    tone: 'blue',
  },
};

export const INTERNAL_REGULATIONS: RegulationArticle[] = [
  // =========================================================================
  // NHÓM 1 — LỖI ĐẶC BIỆT NGHIÊM TRỌNG (11 STT)
  // =========================================================================
  {
    id: 'N1-STT1',
    group: 1,
    stt: 1,
    title: 'Gian lận, trộm cắp, phá hoại',
    scope: 'both',
    defaultCategory: 'property_damage',
    defaultSeverity: 'expulsion',
    suggestBlacklist: true,
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; bồi thường thiệt hại, thu hồi tài sản (trộm cắp giá trị lớn/giấy tờ giả: đề xuất Sa thải ngay & chuyển Công an)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ, chuyển cơ quan Công an nếu có dấu hiệu hình sự',
    notes: [
      'Người chấm công hộ, điểm danh hộ, làm bài hộ bị xử lý cùng lỗi với người được hưởng lợi.',
      'Dùng giấy tờ giả để lấy tiền, hưởng lợi → có dấu hiệu hình sự → chuyển Công an.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Trộm cắp giá trị lớn, có dấu hiệu hình sự: Sa thải ngay từ lần 1 (đề xuất), chuyển Công an.',
      'Kèm bồi thường thiệt hại, thu hồi tài sản.',
    ],
    situations: [
      { num: 1, text: 'Tự ý lấy sắt thép, vật tư mang về nhà, hoặc lấy dụng cụ của Tổ khác để dùng riêng.' },
      { num: 2, text: 'Tự ý mang vật tư, máy móc, thiết bị của Công ty ra ngoài bán, cầm cố hoặc đổi lấy tiền, hàng hóa.' },
      { num: 3, text: 'Cố tình làm hỏng máy móc để người khác bị phạt oan do mâu thuẫn cá nhân.' },
      { num: 4, text: 'Cố tình làm mất tài liệu, giấy tờ của Công ty để né trách nhiệm.' },
      { num: 5, text: 'Xé, vứt phiếu xuất vật tư, hóa đơn, biên bản để tránh bị phát hiện sai sót.' },
      { num: 6, text: 'Cố ý làm rơi, làm hỏng dụng cụ của Công ty và nhà thầu.' },
      { num: 7, text: 'Không đi làm nhưng lẻn ra vị trí chấm công để chấm công rồi bỏ về, hoặc nhờ người khác chấm công hộ để được tính lương.' },
      { num: 8, text: 'Khai khống khối lượng, ngày công, giờ tăng ca hoặc lập chứng từ không có thật để nhận tiền.' },
      { num: 9, text: 'Nhờ người khác điểm danh, ký tên, làm bài kiểm tra hộ trong buổi huấn luyện, đào tạo, thi nâng bậc.' },
      { num: 10, text: 'Đến công trường muộn 45 phút nhưng vẫn chấm công đúng giờ làm việc.' },
      { num: 11, text: 'Dùng bằng cấp, chứng chỉ, CCCD hoặc hồ sơ lý lịch giả khi phỏng vấn để được tuyển dụng vào Công ty.', isKtx: true },
      { num: 12, text: 'Cố ý che, xoay, tắt, tháo, phá hỏng camera hoặc nhờ người khác làm hộ để che giấu hành vi vi phạm, trộm cắp, phá hoại tài sản Công ty.', isKtx: true },
      { num: 13, text: 'Nộp hóa đơn, chứng từ giả để được thanh toán; nộp chứng chỉ, bằng cấp giả cho Công ty; dùng giấy khám bệnh, giấy nghỉ ốm giả để xin nghỉ, xin tiền hỗ trợ.' },
      { num: 14, text: 'Cố tình che giấu, khai báo không trung thực về bệnh truyền nhiễm có nguy cơ ảnh hưởng đến sức khỏe, an toàn của người khác.', isKtx: true },
      { num: 15, text: 'Ở lại hoặc quay lại sau giờ làm, vào khu vực khác để lấy vật tư.' },
    ],
  },
  {
    id: 'N1-STT2',
    group: 1,
    stt: 2,
    title: 'Lợi dụng vị trí để trục lợi',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    suggestBlacklist: true,
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; thu hồi khoản lợi bất chính, bồi thường thiệt hại (giá trị lớn/hối lộ: đề xuất Sa thải ngay)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ, chuyển Công an nếu có dấu hiệu hình sự',
    notes: [
      'Có nhận tiền, quà hoặc lợi ích (cho mình hoặc người quen) → lỗi này. Biết sai phạm mà im lặng nhưng không nhận lợi ích → lỗi Bao che (STT 7).',
      'Lấy tên Công ty để giao dịch vì lợi ích cá nhân mà gây ảnh hưởng nghiêm trọng đến uy tín, tài sản Công ty → Lỗi Nhóm 1.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Thu hồi toàn bộ khoản lợi bất chính; bồi thường thiệt hại (nếu có).',
      'Giá trị lớn hoặc có dấu hiệu nhận hối lộ, lừa đảo: Sa thải ngay từ lần 1 (đề xuất), chuyển Công an.',
    ],
    situations: [
      { num: 16, text: 'Nhận tiền, quà của CN để xếp vào việc nhẹ, ca có phụ cấp; hoặc dọa xếp việc nặng, việc độc hại nếu CN không "biếu" tiền.' },
      { num: 17, text: 'Thu tiền "phí" của CN mới để nhận vào Tổ; thu tiền để đánh giá đạt nâng bậc, hoặc dọa đánh giá hạ bậc để ép CN đưa tiền.' },
      { num: 18, text: 'Ghi khống ngày công, khối lượng cho người thân hoặc cho CN rồi thu lại phần chênh lệch.' },
      { num: 19, text: 'Được giao giữ máy móc, dụng cụ của Tổ nhưng cho người ngoài mượn, thuê để lấy tiền riêng.' },
      { num: 20, text: 'Được giao kiểm đếm, giám sát, phát hiện có người lấy trộm vật tư nhưng nhận tiền để bỏ qua, che giấu, không báo cáo.' },
      { num: 21, text: 'Ưu tiên trái quy định cho người thân, đồng hương: xếp vị trí tốt, phòng KTX tốt, xác nhận công, khối lượng cao hơn thực tế.', isKtx: true },
      { num: 22, text: 'Xưng là người của Công ty, dùng logo, giấy tiêu đề, phong bì... để vay tiền, mua chịu hàng rồi không trả.' },
      { num: 23, text: 'Dùng tên Công ty để nhận tiền, hàng của người khác.' },
      { num: 24, text: 'In, dùng sai mẫu logo, mẫu văn bản của Công ty trong việc làm ăn riêng.' },
      { num: 25, text: 'Trong giờ làm đi sửa đồ, nhận làm "ngoài" cho người khác.' },
      { num: 26, text: 'Dùng xe nâng, máy cắt, máy hàn, dụng cụ của Công ty làm đồ riêng hoặc giúp người ngoài.' },
      { num: 27, text: 'Cho người ngoài mượn phòng họp, bộ đàm, xe, dụng cụ của Công ty.' },
    ],
  },
  {
    id: 'N1-STT3',
    group: 1,
    stt: 3,
    title: 'Không hoàn thành nhiệm vụ quan trọng gây hậu quả nghiêm trọng',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng + bồi thường thiệt hại (gây tai nạn nặng/chết người/thiệt hại lớn: đề xuất Sa thải ngay)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ + bồi thường thiệt hại',
    notes: [
      'Nhiệm vụ quan trọng là việc liên quan trực tiếp đến an toàn con người, tài sản lớn hoặc chất lượng công trình. Không làm hoặc làm qua loa mà đã GÂY HẬU QUẢ NGHIÊM TRỌNG (hoặc kéo dài từ 02 tháng trở lên mà không báo cáo) → Lỗi Nhóm 1 (lỗi này). Chưa gây hậu quả → Đề xuất xử lý theo Lỗi Nhóm 2.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Gây tai nạn lao động nặng, chết người hoặc thiệt hại tài sản nghiêm trọng: Sa thải ngay từ lần 1 (đề xuất).',
      'Kèm bồi thường thiệt hại.',
    ],
    situations: [
      { num: 28, text: 'Được giao kiểm tra xà lan, sàn công tác trước khi thi công nhưng kiểm tra qua loa, không phát hiện liên kết bị lỏng, dẫn đến CN B bị ngã khi leo lên.' },
      { num: 29, text: 'Được giao nghiệm thu nội bộ cốt thép, ván khuôn trước khi đổ bê tông nhưng làm hời hợt, để lọt lỗi; cấu kiện phải đục phá làm lại, lãng phí nhân công và vật tư.' },
      { num: 30, text: 'Được giao canh giới khu vực cẩu hàng nhưng bỏ vị trí, ngồi chơi điện thoại, để người đi vào dưới tải đang cẩu, gây tai nạn.' },
      { num: 31, text: 'Được giao cắt điện, khóa và treo biển "Cấm đóng điện" trước khi sửa chữa nhưng không làm, khiến người khác bị điện giật.' },
      { num: 32, text: 'Trực bảo vệ kho ca đêm nhưng bỏ trực đi ngủ, để kẻ gian lấy mất máy móc, vật tư có giá trị lớn.' },
      { num: 33, text: 'Được giao hoàn thành phần việc của Tổ nhưng để chậm kéo dài từ 02 tháng trở lên, không báo cấp trên và không có kế hoạch khắc phục.' },
      { num: 34, text: 'Đang vận hành thiết bị hoặc làm việc trên cao nhưng ngủ gật gây nguy hiểm.' },
      { num: 35, text: 'Cầm điện thoại khi đang lái xe, vận hành máy, làm việc trên cao.' },
    ],
  },
  {
    id: 'N1-STT4',
    group: 1,
    stt: 4,
    title: 'Chống lệnh hợp pháp hoặc xúi giục đồng nghiệp chống lệnh',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng (chống lệnh dừng thi công vì an toàn gây tai nạn/sự cố: đề xuất Sa thải ngay)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ',
    notes: [
      'Chỉ là chống lệnh khi chỉ đạo đó ĐÚNG quy định. CN được quyền từ chối làm việc khi thấy rõ nguy cơ mất an toàn và phải báo ngay cho cấp trên – trường hợp này không bị xử lý.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Tái phạm lần 3 lỗi không tuân thủ phân công: chuyển xử lý Nhóm 1.',
      'Chống lệnh dừng thi công vì an toàn mà gây tai nạn, sự cố: Sa thải ngay từ lần 1 (đề xuất).',
    ],
    situations: [
      { num: 36, text: 'Vẫn cố tình leo lên làm việc trên cao dù cán bộ an toàn, chỉ huy đã yêu cầu dừng vì gió lớn, mưa giông.' },
      { num: 37, text: 'Tự ý tháo khóa, bóc niêm phong để vận hành tiếp khu vực, thiết bị đã bị khóa, dán niêm phong đình chỉ do mất an toàn.' },
      { num: 38, text: 'Vẫn thi công đè lên phần lỗi, không khắc phục dù cán bộ kỹ thuật, QC đã lập phiếu yêu cầu dừng và khắc phục lỗi chất lượng, ảnh hưởng uy tín Công ty.' },
      { num: 39, text: 'Công khai cãi lại, tuyên bố "không làm" rồi bỏ về lán khi được điều động sang hạng mục khác theo kế hoạch đã duyệt.' },
      { num: 40, text: 'Cố tình né tránh lệnh điều động: báo ốm không có xác nhận, tắt điện thoại, không có mặt tại nơi được điều đến.' },
      { num: 41, text: 'Lôi kéo, kích động các thành viên trong Tổ bỏ ca, không nhận việc để gây áp lực, thay vì kiến nghị qua kênh chính thức của Công ty.' },
      { num: 42, text: 'Kích động đồng nghiệp bất mãn với quản lý, với công việc.' },
    ],
  },
  {
    id: 'N1-STT5',
    group: 1,
    stt: 5,
    title: 'Làm việc sai thẩm quyền/quy định',
    scope: 'both',
    defaultCategory: 'curfew',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; bồi thường nếu gây thiệt hại',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ',
    notes: [],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Gây thiệt hại: bồi thường thiệt hại.',
    ],
    situations: [
      { num: 43, text: 'Tự ký xác nhận khối lượng, biên bản nghiệm thu, phiếu xuất vật tư thay cho cán bộ quản lý trực tiếp, cán bộ kỹ thuật khi không được ủy quyền.' },
      { num: 44, text: 'Tự ý thay đổi cách làm so với biện pháp đã duyệt (bớt cây chống, tháo giằng giàn giáo, thay chủng loại thép, vật tư) khi chưa được kỹ thuật đồng ý.' },
      { num: 45, text: 'Tự lấy chìa khóa lái xe nâng chuyển vật tư khi người lái đi vắng, dù chưa được giao vận hành, chưa có chứng chỉ, vì cho rằng đã xem người khác làm nên biết sử dụng.' },
      { num: 46, text: 'Tự ý thông báo kết quả nâng bậc, hạ bậc, xếp loại cho CN khi chưa có kết luận của Hội đồng đánh giá.' },
      { num: 47, text: 'Tự ý cho người lạ, xe chở vật tư ra vào công trường hoặc KTX mà không có giấy tờ, không được phê duyệt.', isKtx: true },
      { num: 48, text: 'Tự ý cho CN nghỉ, đổi ca, hoặc nhận người mới vào làm khi chưa được cấp có thẩm quyền đồng ý.' },
      { num: 49, text: 'Tự ý ký phiếu lấy vật tư cho tổ đội khi không phải là Đội trưởng giao việc trực tiếp.' },
    ],
  },
  {
    id: 'N1-STT6',
    group: 1,
    stt: 6,
    title: 'Gây mất đoàn kết/ẩu đả nghiêm trọng',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'expulsion',
    suggestBlacklist: true,
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; cố ý gây thương tích/dùng hung khí: Sa thải ngay, buộc rời KTX & chuyển Công an',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Buộc rời KTX vĩnh viễn & chuyển Công an nếu có dấu hiệu hình sự',
    notes: [
      'Có gây thương tích, thiệt hại nghiêm trọng, dùng hung khí, cố ý chia rẽ → Nhóm 1. Chỉ cãi vã, xô xát chưa gây thương tích → Nhóm 2 (STT 2). Tái phạm lần 2 lỗi đó → chuyển về lỗi Nhóm 1.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng: Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Tái phạm lần 2 lỗi xô xát, cãi vã: chuyển xử lý Nhóm 1.',
      'Cố ý gây thương tích, dùng hung khí: Sa thải ngay từ lần 1 (đề xuất); chuyển Công an nếu có dấu hiệu hình sự.',
    ],
    situations: [
      { num: 50, text: 'Lao vào đánh nhau tại công trường, KTX gây thương tích vì mâu thuẫn chuyện riêng (nợ tiền, uống rượu).', isKtx: true },
      { num: 51, text: 'Rủ người trong Tổ hoặc người ngoài kéo đến lán, phòng KTX của CN B để đe dọa, hành hung.', isKtx: true },
      { num: 52, text: 'Dùng gậy, thanh sắt, búa hoặc dụng cụ lao động để đánh người khác.', isKtx: true },
      { num: 53, text: 'Xô xát tập thể giữa CN hai Tổ gây thương tích hoặc thiệt hại nghiêm trọng khi tranh giành mặt bằng, vật tư, máy móc.', isKtx: true },
      { num: 54, text: 'Xúi giục, cầm đầu nhóm cô lập, gây sức ép buộc CN B phải bỏ Tổ hoặc xin nghỉ việc.' },
      { num: 55, text: 'Đăng bài, nhắn tin trên mạng xã hội, nhóm Zalo xúc phạm, bịa đặt, kích động chia rẽ giữa các Tổ, giữa người các vùng miền.', isKtx: true },
    ],
  },
  {
    id: 'N1-STT7',
    group: 1,
    stt: 7,
    title: 'Bao che lỗi lớn',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng (bao che trộm cắp lớn / che giấu TNLĐ: đề xuất Sa thải ngay)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ',
    notes: [
      'Che giấu vì được nhận tiền, quà hoặc lợi ích → lỗi trục lợi (STT 2).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất: Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Bao che trộm cắp giá trị lớn, che giấu tai nạn lao động: Sa thải ngay từ lần 1 (đề xuất).',
    ],
    situations: [
      { num: 56, text: 'Biết CN B lấy trộm vật tư mang ra ngoài nhưng không báo cáo, còn dặn cả Tổ giữ kín.' },
      { num: 57, text: 'Cùng mọi người thống nhất khai sai nguyên nhân, dọn hiện trường để che lỗi cho người vi phạm khi xảy ra tai nạn, sự cố.' },
      { num: 58, text: 'Sửa bảng chấm công, sổ kho, phiếu xuất (khi được giao chấm công, giữ kho) để hợp thức hóa sai phạm của người khác.' },
      { num: 59, text: 'Biết Tổ phó thu tiền của CN mới nhưng không báo cáo; khi Thanh tra hỏi thì trả lời "không biết".' },
      { num: 60, text: 'Cố ý khai không đúng sự thật, làm chứng sai, không cung cấp thông tin để bảo vệ đồng nghiệp vi phạm khi được Thanh tra mời làm việc.' },
    ],
  },
  {
    id: 'N1-STT8',
    group: 1,
    stt: 8,
    title: 'Cưỡng ép thực hiện hành vi sai trái/xúc phạm đồng nghiệp/đối tác',
    scope: 'both',
    defaultCategory: 'fighting',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng (ép làm việc mất an toàn gây tai nạn: đề xuất Sa thải ngay)',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ',
    notes: [
      'Chỉ to tiếng, cãi vã, chửi bới thông thường, chưa xúc phạm danh dự, nhân phẩm → Nhóm 2 (STT 2). Lăng mạ, miệt thị, xúc phạm danh dự, nhân phẩm → lỗi này.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng: Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Ép làm việc mất an toàn gây tai nạn: Sa thải ngay từ lần 1 (đề xuất).',
    ],
    situations: [
      { num: 61, text: 'Ép CN làm việc trên cao khi chưa có dây an toàn, giàn giáo chưa được nghiệm thu, đe dọa "không làm thì trừ công, cho nghỉ việc".' },
      { num: 62, text: 'Chỉ đạo CN bỏ bước theo quy trình (không vệ sinh cốt thép, tháo ván khuôn khi chưa đủ thời gian) để kịp tiến độ; CN phản đối vẫn bị ép làm.' },
      { num: 63, text: 'Ép CN ký vào bảng chấm công, phiếu lương, bản tường trình, biên bản có nội dung sai thực tế.' },
      { num: 64, text: 'Ép CN trong Tổ nộp tiền hoặc làm việc riêng cho mình (chở đồ, nấu ăn, sửa nhà) ngoài nhiệm vụ được giao.' },
      { num: 65, text: 'Chửi bới tục tĩu, lăng mạ, miệt thị cá nhân (vùng miền, ngoại hình, hoàn cảnh) hoặc đe dọa đồng nghiệp, nhân viên nhà thầu, Chủ đầu tư trước đông người.', isKtx: true },
    ],
  },
  {
    id: 'N1-STT9',
    group: 1,
    stt: 9,
    title: 'Tàng trữ/sử dụng vũ khí, ma túy/chất cấm',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'expulsion',
    suggestBlacklist: true,
    firstOffensePenalty: 'Đề xuất Sa thải ngay từ lần 1, buộc rời KTX; lập biên bản giữ nguyên hiện trạng tang vật và bàn giao Công an',
    repeatOffensePenalty: 'Sa thải ngay lập tức & bàn giao cơ quan Công an',
    notes: [],
    penalties: [
      'Đề xuất: Sa thải ngay từ lần 1 (QĐ: Sa thải hoặc chấm dứt HĐLĐ).',
      'Lập biên bản, giữ nguyên hiện trạng tang vật, bàn giao Công an.',
    ],
    situations: [
      { num: 66, text: 'Cất giấu ma túy hoặc dụng cụ sử dụng ma túy trong tủ đồ, balo, chăn gối (bị phát hiện khi kiểm tra đột xuất KTX).', isKtx: true },
      { num: 67, text: 'Có kết quả test nhanh dương tính với ma túy, hoặc sử dụng ma túy tổng hợp (thuốc lắc, ketamine...) trong giờ làm việc, tại công trường, KTX.', isKtx: true },
      { num: 68, text: 'Mang dao, kiếm, mã tấu, súng tự chế, bình xịt hơi cay vào công trường, KTX hoặc rút ra để đe dọa, giải quyết mâu thuẫn.', isKtx: true },
      { num: 69, text: 'Tàng trữ, sử dụng trái phép pháo nổ, vật liệu nổ, công cụ hỗ trợ (dùi cui điện, súng bắn đạn cao su) tại công trường, KTX.', isKtx: true },
      { num: 70, text: 'Mua bán, cho, rủ rê người khác sử dụng ma túy, chất cấm.', isKtx: true },
    ],
  },
  {
    id: 'N1-STT10',
    group: 1,
    stt: 10,
    title: 'Vi phạm nghiêm trọng an ninh thông tin',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; tiết lộ bí mật kinh doanh (bản vẽ, hồ sơ, số liệu): đề xuất Sa thải ngay + bồi thường',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Chấm dứt HĐLĐ + chuyển Công an nếu có dấu hiệu hình sự',
    notes: [
      'Chỉ làm mất bản vẽ, hồ sơ được giao giữ mà không có dấu hiệu bị lộ, bị tiết lộ → xem xét lỗi Nhóm 2.',
      'Tung tin sai sự thật, làm mất uy tín Công ty, hoặc làm lộ bí mật kinh doanh (bản vẽ, hồ sơ, số liệu) → Nhóm 1.',
      'Đăng thông tin nội bộ thông thường, chưa lộ bí mật, chưa ảnh hưởng uy tín → Nhóm 2 (xem STT 16).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất áp dụng thống nhất (theo mẫu STT 1): Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Tiết lộ bí mật kinh doanh (bản vẽ, hồ sơ, số liệu dự án): Sa thải ngay từ lần 1 (đề xuất).',
      'Kèm bồi thường thiệt hại (nếu có).',
    ],
    situations: [
      { num: 71, text: 'Chụp bản vẽ, hồ sơ thiết kế, biện pháp thi công, văn bản, thông báo nội bộ gửi cho người ngoài, nhà thầu khác hoặc đăng lên mạng xã hội khi chưa được phép.' },
      { num: 72, text: 'Được giao giữ bản vẽ, hồ sơ nghiệm thu của Tổ nhưng cho nhân viên nhà thầu khác chụp lại, sao chép mang ra ngoài.' },
      { num: 73, text: 'Quay video, livestream sự cố, tai nạn, khu vực cấm của công trường đăng lên TikTok, Facebook, ảnh hưởng uy tín Công ty.' },
      { num: 74, text: 'Gửi danh sách, thông tin cá nhân của CN trong Tổ (CCCD, số điện thoại, lương) hoặc tài khoản, mật khẩu hệ thống của Công ty cho người ngoài.', isKtx: true },
      { num: 75, text: 'Để người lạ tự ý lấy, chụp bản vẽ, hồ sơ thi công được giao giữ.' },
      { num: 76, text: 'Chụp ảnh, quay video sự cố tại công trường, KTX đăng lên Facebook, TikTok.', isKtx: true },
      { num: 77, text: 'Trả lời phóng viên, gửi ảnh, video cho báo chí về sự cố trong Công ty.' },
      { num: 78, text: 'Đưa thông tin bảng lương, bảng thưởng của Công ty, thông báo nội bộ lên mạng xã hội, hoặc cho người ngoài Công ty biết.' },
    ],
  },
  {
    id: 'N1-STT11',
    group: 1,
    stt: 11,
    title: 'Quấy rối tình dục tại nơi làm việc',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'expulsion',
    suggestBlacklist: true,
    firstOffensePenalty: 'Trừ 100% Thưởng YTCLCV 01 tháng; đụng chạm cơ thể / quay lén / đòi đổi chác: Sa thải ngay, buộc rời KTX & chuyển Công an',
    repeatOffensePenalty: 'Tái phạm: Đề xuất Sa thải / Buộc rời KTX & chuyển Công an nếu có dấu hiệu tội phạm',
    notes: [
      'Áp dụng với mọi giới. Người bị quấy rối im lặng không có nghĩa là đồng ý.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung: Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập (lương, Thưởng YTCLCV); vi phạm pháp luật hình sự: chuyển cơ quan Công an.',
      'Đề xuất: Vi phạm lần 1 trừ 100% Thưởng YTCLCV 01 tháng; tái phạm: Sa thải.',
      'Đụng chạm cơ thể, quay lén, đòi đổi chác: Sa thải ngay từ lần 1 (đề xuất).',
      'Có dấu hiệu tội phạm: chuyển Công an.',
    ],
    situations: [
      { num: 195, text: 'Tiếp tục gửi ảnh, tin nhắn có nội dung tình dục cho đồng nghiệp dù đã bị yêu cầu dừng, còn nói là "chỉ đùa".', isKtx: true },
      { num: 196, text: 'Cố ý đụng chạm, sờ vào cơ thể người khác trái ý muốn khi làm việc, khi đi lại trong KTX.', isKtx: true },
      { num: 197, text: 'Nói đùa tục tĩu, bình phẩm về cơ thể, có cử chỉ khiêu dâm với đồng nghiệp, nhân viên nhà ăn, nhân viên vệ sinh.', isKtx: true },
      { num: 198, text: 'Quay lén, chụp lén người khác tại khu tắm, nhà vệ sinh, phòng ở.', isKtx: true },
      { num: 199, text: 'Gợi ý, đòi hỏi quan hệ tình cảm, tình dục để đổi lấy việc nhẹ, chấm công, đánh giá nâng bậc.' },
    ],
  },

  // =========================================================================
  // NHÓM 2 — LỖI LỚN (19 STT)
  // =========================================================================
  {
    id: 'N2-STT1',
    group: 2,
    stt: 1,
    title: 'Vi phạm quy định an ninh thông tin (mục II.8.1, 8.3), sử dụng AI/ứng dụng không được phép',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ Thưởng YTCLCV 01 tháng căn cứ theo mức độ vi phạm; khóa/thu hồi tài khoản, gỡ ứng dụng vi phạm',
    repeatOffensePenalty: 'Tái phạm hoặc làm lộ thông tin mật: Chuyển xử lý Nhóm 1 (Sa thải)',
    notes: [
      'Sử dụng sai quy định nhưng chưa làm lộ thông tin → Nhóm 2 (lỗi này). Mua bán, phát tán, sao chép/chia sẻ trái phép (kể cả đưa bản vẽ, dữ liệu mật lên ứng dụng AI, trang web bên ngoài), tiết lộ Thông tin mật → Nhóm 1.',
    ],
    penalties: [
      'Trừ Thưởng YTCLCV 01 tháng căn cứ theo mức độ vi phạm G15.',
      'Khóa, thu hồi tài khoản; gỡ ứng dụng, phần mềm vi phạm.',
    ],
    situations: [
      { num: 79, text: 'Chụp danh sách CN, bảng chấm công, bản vẽ đưa lên ứng dụng AI, trang dịch hoặc chuyển đổi file trực tuyến để nhờ xử lý.' },
      { num: 80, text: 'Cho người khác mượn tài khoản ứng dụng chấm công, hệ thống nội bộ, hoặc dùng tài khoản của người khác.' },
      { num: 81, text: 'Tự lập nhóm Zalo, Facebook để trao đổi, gửi bản vẽ, kế hoạch thi công khi chưa được phê duyệt.' },
      { num: 82, text: 'Gửi thông tin công việc nhạy cảm (bảng lương, kết quả đánh giá bậc thợ) qua tin nhắn mạng xã hội.' },
      { num: 83, text: 'Cài ứng dụng lạ, cắm USB không rõ nguồn gốc vào máy tính của Công ty.' },
    ],
  },
  {
    id: 'N2-STT2',
    group: 2,
    stt: 2,
    title: 'Gây rối/xô xát/cãi vã (lần đầu)',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV',
    repeatOffensePenalty: 'Tái phạm lần đầu: Trừ 1.000.000đ/lần (N2-STT3); Tái phạm lần 2: Chuyển xử lý Nhóm 1 (Sa thải)',
    notes: [
      'Đã gây thương tích, có hung khí hoặc kéo bè nhóm → Nhóm 1 (STT 6). Có lời nói, hành vi xúc phạm danh dự, nhân phẩm → Nhóm 1 (STT 8).',
    ],
    penalties: [
      'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV.',
    ],
    situations: [
      { num: 84, text: 'Tranh nhau máy móc, vị trí làm việc, cãi nhau to tiếng, chửi bới giữa công trường.' },
      { num: 85, text: 'Xô đẩy, giằng co với CN Tổ khác khi tranh chấp mặt bằng, vật tư (chưa gây thương tích).' },
      { num: 86, text: 'Uống rượu bia say, la hét, gây ồn ào, mất trật tự tại KTX sau giờ quy định.', isKtx: true },
      { num: 87, text: 'To tiếng, thách thức, đe dọa bảo vệ, cán bộ giám sát, nhân viên nhà thầu khi bị nhắc nhở.', isKtx: true },
      { num: 88, text: 'Cãi vã, gây sự với nhân viên nhà ăn, quản lý KTX vì không hài lòng suất ăn, giờ giấc sinh hoạt.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT3',
    group: 2,
    stt: 3,
    title: 'Gây rối/xô xát/cãi vã (tái phạm)',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Tái phạm lần đầu: Trừ 1.000.000đ/lần vi phạm',
    repeatOffensePenalty: 'Tái phạm lần 2: Chuyển xử lý theo Nhóm 1 (Sa thải)',
    notes: [
      'Áp dụng cho hành vi tái phạm cãi vã, gây rối, say rượu gây ồn tại KTX sau khi đã bị lập biên bản trước đó.',
    ],
    penalties: [
      'Tái phạm lần đầu: Trừ 1.000.000đ/lần vi phạm.',
      'Tái phạm lần 2: Chuyển xử lý theo Nhóm 1.',
    ],
    situations: [
      { num: 89, text: 'Tiếp tục gây gổ, xô đẩy CN B dù tuần trước đã bị lập biên bản vì cãi nhau với CN B.', isKtx: true },
      { num: 90, text: 'Tiếp tục say rượu gây ồn ở KTX nhiều lần dù đã bị lập biên bản, trừ thưởng.', isKtx: true },
      { num: 91, text: 'Tiếp tục to tiếng, thách thức tại buổi họp Tổ dù đã bị xử lý vì xô đẩy CN Tổ khác.' },
      { num: 92, text: 'Bị ghi nhận từ 02 lần trở lên trong 01 tháng cãi vã với các đồng nghiệp khác nhau.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT4',
    group: 2,
    stt: 4,
    title: 'Không tuân thủ ATLĐ/PCCN',
    scope: 'ktx',
    defaultCategory: 'fire_safety',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Trừ 500.000đ Thưởng YTCLCV/lần; dừng ngay hành vi vi phạm, huấn luyện lại ATLĐ/PCCN (hút thuốc nơi nguy cơ cháy nổ cao: Sa thải)',
    repeatOffensePenalty: 'Tái phạm hoặc gây cháy nổ, tai nạn nghiêm trọng: Chuyển Nhóm 1 (Sa thải) + bồi thường thiệt hại',
    notes: [
      'Thiếu đồ bảo hộ thông thường (giày, áo, quai mũ...) → Nhóm 3.',
      'Không đeo dây an toàn khi làm việc trên cao hoặc thiếu trang bị bảo vệ mà trực tiếp có nguy cơ gây tai nạn nghiêm trọng → lỗi này.',
      'Hành vi trực tiếp có nguy cơ gây tai nạn, cháy nổ → Nhóm 2 (lỗi này). Đã gây tai nạn, sự cố nghiêm trọng → xem xét Nhóm 1.',
      'Hút thuốc ở nơi cấm thông thường → Nhóm 2. Hút thuốc ở khu vực có biển cấm, nguy cơ cháy nổ cao → Nhóm 1. Gây cháy, thiệt hại → bồi thường (STT 12).',
      'Vừa lái xe, vận hành máy, làm việc trên cao vừa dùng điện thoại → xem tình huống số 35 (STT 3).',
    ],
    penalties: [
      'Trừ 500.000đ Thưởng YTCLCV/lần vi phạm.',
      'Biện pháp kèm theo: dừng ngay công việc; huấn luyện lại ATLĐ/PCCN trước khi làm tiếp.',
      'Gây thiệt hại: bồi thường.',
      'Hút thuốc tại khu vực có biển cấm, nguy cơ hỏa hoạn cao: Sa thải (Điều 38.11.10).',
    ],
    situations: [
      { num: 93, text: 'Làm việc trên cao (giàn giáo, mép sàn, mái) có đeo dây an toàn nhưng không móc vào điểm neo.' },
      { num: 94, text: 'Tự ý tháo lan can, lưới chắn, nắp đậy hố, rào chắn để làm cho nhanh mà không lắp trả lại.' },
      { num: 95, text: 'Tháo tấm chắn, chèn hoặc vô hiệu hóa cảm biến, công tắc an toàn của máy cắt rồi tiếp tục cắt, vì thấy tấm chắn vướng khi đưa vật liệu vào.' },
      { num: 96, text: 'Chui qua dây cảnh báo, đi tắt ngay dưới bó thép đang được cẩu lên để sang khu bên cạnh.' },
      { num: 97, text: 'Đứng trực tiếp lên hai càng xe nâng, nhờ người lái nâng lên để lắp vật tư trên cao thay vì dùng thiết bị làm việc trên cao phù hợp.' },
      { num: 98, text: 'Chui xuống gầm xe tải đang đỗ để tránh nắng vào giờ nghỉ trưa, dù công trường đã bố trí khu nghỉ và phổ biến không nghỉ dưới gầm xe.' },
      { num: 99, text: 'Hàn, cắt kim loại khi chưa có giấy phép làm việc nóng, không có bình chữa cháy.' },
      { num: 100, text: 'Tự đấu thêm ổ cắm, dùng bếp điện nấu ăn dù phòng KTX đã niêm yết cấm đun nấu.', isKtx: true },
      { num: 101, text: 'Để vật tư chắn lối thoát hiểm, tủ chữa cháy.', isKtx: true },
      { num: 102, text: 'Hút thuốc trong phòng làm việc, nhà vệ sinh, hành lang, sàn đang thi công.', isKtx: true },
      { num: 103, text: 'Hút thuốc ở khu vực có nhiều gỗ, cốp pha, bao tải, vật liệu dễ cháy.' },
      { num: 104, text: 'Hút thuốc cạnh kho vật tư, kho sơn, nơi chứa xăng dầu, gas có biển cấm lửa.' },
      { num: 105, text: 'Vứt tàn thuốc chưa tắt vào đống rác, đống vật liệu dễ cháy.', isKtx: true },
      { num: 106, text: 'Hút thuốc lá điện tử trong lán trại, KTX, khu làm việc.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT5',
    group: 2,
    stt: 5,
    title: 'Tổ chức tụ tập đánh bạc, cá độ, lô đề hoặc sử dụng chất cấm (lần đầu)',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Vi phạm lần đầu: Trừ 1.000.000đ Thưởng YTCLCV',
    repeatOffensePenalty: 'Tái phạm (lần 2 trở đi): Chuyển xử lý theo Nhóm 1 (Sa thải / Chấm dứt HĐLĐ)',
    notes: [
      'Ma túy, chất ma túy → Nhóm 1 (STT 9).',
    ],
    penalties: [
      'Vi phạm lần đầu: Trừ 1.000.000đ Thưởng YTCLCV.',
      'Tái phạm: Chuyển xử lý theo Nhóm 1.',
    ],
    situations: [
      { num: 107, text: 'Đánh bài, xóc đĩa ăn tiền tại lán trại, phòng KTX, khu nghỉ trưa.', isKtx: true },
      { num: 108, text: 'Cá độ bóng đá qua mạng, ghi lô đề trong giờ làm việc hoặc tại KTX, rủ đồng nghiệp cùng tham gia.', isKtx: true },
      { num: 109, text: 'Làm "chủ" ghi lô đề, cho đồng nghiệp vay tiền để đánh bạc, cá độ.', isKtx: true },
      { num: 110, text: 'Cho mượn phòng KTX, lán trại làm địa điểm để người khác tụ tập đánh bạc.', isKtx: true },
      { num: 111, text: 'Sử dụng thuốc lá điện tử, thuốc lá nung nóng, bóng cười tại công trường, KTX.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT6',
    group: 2,
    stt: 6,
    title: 'Tụ tập đánh bạc, cá độ, lô đề hoặc sử dụng chất cấm (tái phạm)',
    scope: 'ktx',
    defaultCategory: 'fighting',
    defaultSeverity: 'expulsion',
    suggestBlacklist: true,
    firstOffensePenalty: 'Tái phạm (lần 2 trở đi): Chuyển xử lý Nhóm 1 – áp dụng Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập',
    repeatOffensePenalty: 'Chuyển xử lý Nhóm 1 – Sa thải / Buộc rời KTX',
    notes: [
      'Tiếp tục vi phạm ở dự án mới dù đã bị xử lý tại dự án cũ vẫn tính là tái phạm.',
    ],
    penalties: [
      'Tái phạm (lần vi phạm thứ 2 trở đi): Chuyển xử lý theo Nhóm 1 – áp dụng Sa thải hoặc chấm dứt HĐLĐ và/hoặc cắt, giảm thu nhập.',
    ],
    situations: [
      { num: 112, text: 'Tiếp tục tham gia đánh bạc dù đã bị lập biên bản vì đánh bài ăn tiền ở KTX.', isKtx: true },
      { num: 113, text: 'Tiếp tục cá độ, rủ người khác cá độ dù đã bị xử lý vì ghi lô đề.', isKtx: true },
      { num: 114, text: 'Tiếp tục để người khác tụ tập đánh bài dù đã bị xử lý vì cho mượn phòng làm chỗ đánh bạc.', isKtx: true },
      { num: 115, text: 'Tiếp tục vi phạm ở dự án mới dù đã bị xử lý vì đánh bạc tại dự án cũ (vẫn tính là tái phạm).', isKtx: true },
      { num: 116, text: 'Tiếp tục sử dụng thuốc lá điện tử tại công trường, KTX dù đã bị lập biên bản, trừ thưởng.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT7',
    group: 2,
    stt: 7,
    title: 'Không tuân thủ phân công/chỉ đạo (lần đầu)',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV',
    repeatOffensePenalty: 'Tái phạm lần đầu & lần 2: Trừ 1.000.000đ/lần (N2-STT8); Tái phạm lần 3: Chuyển xử lý tăng nặng / Nhóm 1',
    notes: [
      'Có lý do chính đáng (ốm đau, nguy cơ mất an toàn, thiếu vật tư) và đã báo cáo → không vi phạm. Công khai chống đối, kích động người khác hoặc bất chấp lệnh dừng an toàn → Nhóm 1 (STT 4).',
    ],
    penalties: [
      'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV.',
    ],
    situations: [
      { num: 117, text: 'Không làm, ngồi chơi điện thoại khi được Tiểu đội trưởng giao dọn mặt bằng, bốc xếp vật tư mà không có lý do.' },
      { num: 118, text: 'Tự ý bỏ vị trí, quay về chỗ cũ hoặc về lán nghỉ khi được điều sang hỗ trợ Tổ khác.' },
      { num: 119, text: 'Cố tình làm chậm, kéo dài thời gian để không phải nhận thêm việc.' },
      { num: 120, text: 'Không sửa lỗi, khắc phục theo yêu cầu của cán bộ kỹ thuật, QC trong thời hạn được giao.' },
      { num: 121, text: 'Viện lý do không chính đáng, lần lữa, không có mặt đúng thời gian khi được thông báo điều động sang dự án khác.' },
      { num: 122, text: 'Nói "không phải việc của tôi", đẩy việc được giao sang CN B.' },
      { num: 123, text: 'Cố tình từ chối yêu cầu hợp lý của Tiểu đội trưởng, Chủ đầu tư, tư vấn giám sát.' },
    ],
  },
  {
    id: 'N2-STT8',
    group: 2,
    stt: 8,
    title: 'Không tuân thủ phân công/chỉ đạo (tái phạm lần 1–2)',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Tái phạm lần đầu và lần 2: Trừ 1.000.000đ/lần vi phạm',
    repeatOffensePenalty: 'Tái phạm lần 3: Chuyển xử lý Nhóm 1 (theo STT 4 Nhóm 1)',
    notes: [],
    penalties: [
      'Tái phạm lần đầu và lần 2: Trừ 1.000.000đ/lần vi phạm.',
    ],
    situations: [
      { num: 124, text: 'Tiếp tục từ chối việc được giao ngay hôm sau dù đã bị Tiểu đội trưởng nhắc nhở, lập biên bản vì không nhận việc.' },
      { num: 125, text: 'Tiếp tục bỏ đi nơi khác trong giờ làm dù đã bị lập biên bản, trừ thưởng vì bỏ vị trí.' },
      { num: 126, text: 'Tiếp tục kéo dài, không hoàn thành phần việc được giao dù đã bị lập biên bản, trừ thưởng vì cố tình làm chậm.' },
      { num: 127, text: 'Tiếp tục để quá hạn không khắc phục lỗi theo phiếu yêu cầu của QC dù đã bị lập biên bản, trừ thưởng.' },
      { num: 128, text: 'Tiếp tục không chấp hành ở lần điều động tiếp theo dù đã bị lập biên bản vì không có mặt theo lệnh điều động.' },
    ],
  },
  {
    id: 'N2-STT9',
    group: 2,
    stt: 9,
    title: 'Không tuân thủ phân công/chỉ đạo (tái phạm lần 3)',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Tái phạm lần 3: Chuyển xử lý theo Nhóm 2 (hoặc nâng lên Nhóm 1 theo STT 4 Nhóm 1)',
    repeatOffensePenalty: 'Chuyển xử lý Nhóm 1 (Sa thải)',
    notes: [],
    penalties: [
      'Tái phạm lần 3: Chuyển xử lý theo Nhóm 2 (xem thêm Nhóm 1 STT 4 về tái phạm lần 3).',
    ],
    situations: [
      { num: 129, text: 'Không chấp hành lệnh điều động sang hạng mục khác lần thứ 4 dù đã bị xử lý 03 lần, khiến Tổ thiếu người, chậm đổ bê tông.' },
      { num: 130, text: 'Vẫn không phổ biến kế hoạch, không bố trí người, làm hạng mục chậm so với kế hoạch dù đã bị xử lý nhiều lần vì không triển khai chỉ đạo của cấp trên xuống Tổ.' },
      { num: 131, text: 'Liên tục không hoàn thành phần việc được giao dù đã bị xử lý, Tổ phải bố trí người làm thay, tăng ca để bù tiến độ.' },
      { num: 132, text: 'Thường xuyên bỏ vị trí giữa ca dù đã bị lập biên bản nhiều lần, làm gián đoạn dây chuyền công việc của Tổ khác.' },
      { num: 133, text: 'Nhiều lần không khắc phục tồn tại theo yêu cầu của Chủ đầu tư, Tư vấn giám sát, dẫn đến Công ty bị nhắc nhở bằng văn bản.' },
    ],
  },
  {
    id: 'N2-STT10',
    group: 2,
    stt: 10,
    title: 'Thiếu trách nhiệm làm hư hỏng/thất thoát vật tư, CCDC vượt định mức (lần đầu)',
    scope: 'site',
    defaultCategory: 'property_damage',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV + bồi thường thiệt hại theo giá trị mất mát, hư hỏng',
    repeatOffensePenalty: 'Tái phạm từ lần thứ 2 trở đi: Trừ 1.000.000đ/lần + bồi thường + không giao quản lý kho/CCDC (N2-STT11)',
    notes: [
      'Cố ý lấy hoặc cố ý làm hỏng → Nhóm 1 (STT 1). Ngoài xử lý vi phạm, CN có thể phải bồi thường.',
    ],
    penalties: [
      'Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV.',
      'Kèm bồi thường thiệt hại theo giá trị mất mát, hư hỏng.',
    ],
    situations: [
      { num: 134, text: 'Để máy khoan, máy cắt ngoài công trường qua đêm, không cất vào kho, dẫn đến bị mất.' },
      { num: 135, text: 'Để xi măng, vật tư điện, ống nước ngoài trời không che chắn, bị mưa ướt, hư hỏng.' },
      { num: 136, text: 'Cắt thép, ván khuôn không theo bản vẽ, không tận dụng vật tư thừa, gây hao hụt vượt định mức.' },
      { num: 137, text: 'Không khóa kho, không ghi sổ xuất nhập khi được giao giữ kho, để thất thoát vật tư.' },
      { num: 138, text: 'Dùng máy sai mục đích (dùng máy mài thay búa, chạy máy quá tải) làm hỏng thiết bị.' },
    ],
  },
  {
    id: 'N2-STT11',
    group: 2,
    stt: 11,
    title: 'Thiếu trách nhiệm làm hư hỏng/thất thoát vật tư, CCDC vượt định mức (tái phạm)',
    scope: 'site',
    defaultCategory: 'property_damage',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Tái phạm từ lần 2 trở đi: Trừ 1.000.000đ/lần + bồi thường thiệt hại + không giao quản lý kho/CCDC',
    repeatOffensePenalty: 'Đề xuất không giao quản lý kho/CCDC, xem xét nâng khung xử lý',
    notes: [],
    penalties: [
      'Tái phạm từ lần thứ 2 trở đi: Trừ 1.000.000đ/lần vi phạm.',
      'Kèm bồi thường thiệt hại.',
      'Đề xuất: không giao tiếp tục việc quản lý kho, công cụ dụng cụ.',
    ],
    situations: [
      { num: 139, text: 'Tiếp tục làm mất máy cắt cầm tay được giao ở tháng sau dù đã bị xử lý vì làm mất máy khoan.' },
      { num: 140, text: 'Để kho nhiều lần kiểm kê phát hiện thiếu vật tư mà không giải trình được.' },
      { num: 141, text: 'Tiếp tục để xi măng ngoài trời bị hỏng dù đã bị xử lý vì không che chắn vật tư.' },
      { num: 142, text: 'Tiếp tục làm hỏng máy do cùng nguyên nhân dù đã bị lập biên bản, trừ thưởng vì dùng máy sai mục đích.' },
      { num: 143, text: 'Để Tổ nhiều lần hao hụt vật tư vượt định mức dù đã bị xử lý.' },
    ],
  },
  {
    id: 'N2-STT12',
    group: 2,
    stt: 12,
    title: 'Sai sót/vi phạm gây thiệt hại',
    scope: 'both',
    defaultCategory: 'property_damage',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Đền bù thiệt hại theo quyết định của cấp có thẩm quyền + áp dụng song song hình thức xử lý nhóm lỗi tương ứng',
    repeatOffensePenalty: 'Tăng nặng kỷ luật + bồi thường toàn bộ thiệt hại',
    notes: [],
    penalties: [
      'Tiểu đội trưởng/CN phải đền bù thiệt hại do sai sót, vi phạm của mình gây ra.',
      'Mức đền bù do cán bộ lãnh đạo có thẩm quyền quyết định trong từng trường hợp (theo cẩm nang phân quyền).',
      'Áp dụng song song với hình thức xử lý của nhóm lỗi tương ứng.',
    ],
    situations: [
      { num: 180, text: 'Vận hành máy trộn, máy cắt sai hướng dẫn (không kiểm tra dầu, chạy quá tải) làm cháy động cơ.' },
      { num: 181, text: 'Đẩy xe rùa, lái xe nâng bất cẩn va vào kính, cửa, thiết bị đã lắp đặt làm vỡ, hỏng.' },
      { num: 182, text: 'Làm rơi vật tư, dụng cụ từ trên cao làm hư hỏng vật tư, thiết bị, phương tiện bên dưới.' },
      { num: 183, text: 'Làm sai bản vẽ (đặt sai ống chờ, đi sai tuyến cáp, đổ bê tông sai cao độ) phải đục phá, làm lại.' },
      { num: 184, text: 'Làm mất máy móc, dụng cụ đã ký nhận quản lý.' },
    ],
  },
  {
    id: 'N2-STT13',
    group: 2,
    stt: 13,
    title: 'Sử dụng rượu, bia, đồ uống có cồn không đúng quy định',
    scope: 'ktx',
    defaultCategory: 'alcohol',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Đề xuất lần đầu: Trừ 70% Thưởng YTCLCV 01 tháng (không cho vào làm việc/dừng ngay)',
    repeatOffensePenalty: 'Tái phạm: Chuyển xử lý Nhóm 1 (Sa thải)',
    notes: [
      'Say rượu gây ồn, gây rối tại KTX → Nhóm 2 (xem tình huống số 86, STT 2).',
    ],
    penalties: [
      'Trừ Thưởng YTCLCV 01 tháng căn cứ theo mức độ vi phạm (Nhóm 2 – lỗi không tuân thủ Quy định tại nơi làm việc).',
      'Đề xuất: lần đầu trừ 70% Thưởng YTCLCV; tái phạm chuyển Nhóm 1.',
    ],
    situations: [
      { num: 185, text: 'Uống bia trong giờ nghỉ trưa rồi trở lại lái xe nâng, dù đã được phổ biến quy định cấm uống rượu, bia trước khi vận hành thiết bị.' },
      { num: 186, text: 'Uống rượu tại bữa trưa rồi lên giàn giáo làm việc trên cao, hoặc đấu nối điện.' },
      { num: 187, text: 'Mang rượu, bia vào công trường, lán trại và uống trong giờ làm việc.', isKtx: true },
      { num: 188, text: 'Có kết quả dương tính khi kiểm tra nồng độ cồn đầu ca nhưng vẫn đòi vào làm việc.' },
      { num: 189, text: 'Say rượu đến công trường, nói năng lè nhè, không làm chủ được hành vi.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT14',
    group: 2,
    stt: 14,
    title: 'Thi công không đúng hướng dẫn kỹ thuật',
    crossGroupLabel: 'Nhóm 2 / Nhóm 3',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Lỗi kỹ thuật nhỏ: Nhắc nhở và/hoặc trừ 100.000đ; phải đục phá làm lại/cố ý làm sai: Trừ Thưởng YTCLCV 01 tháng + bồi thường',
    repeatOffensePenalty: 'Tái phạm / gây thiệt hại lớn: Chuyển Nhóm 2 trừ thưởng 01 tháng hoặc Nhóm 1 + bồi thường',
    notes: [
      'Tự ý thay đổi biện pháp thi công → Nhóm 1 (xem tình huống số 44, STT 5). Làm sai do Tiểu đội trưởng chỉ đạo → Nhóm 1.',
    ],
    penalties: [
      'Lỗi kỹ thuật nhỏ, khắc phục được ngay: Nhóm 3 – nhắc nhở và/hoặc trừ 100.000đ Thưởng YTCLCV/lần.',
      'Phải đục phá, làm lại hoặc cố ý làm sai quy trình: Nhóm 2 – trừ Thưởng YTCLCV 01 tháng theo mức độ.',
      'Kèm bồi thường thiệt hại.',
    ],
    situations: [
      { num: 190, text: 'Buộc thép thưa, thiếu điểm buộc so với hướng dẫn để làm cho nhanh.' },
      { num: 191, text: 'Trộn vữa không đúng tỷ lệ, xây tường không căng dây nên tường bị nghiêng.' },
      { num: 192, text: 'Đổ bê tông không đầm hoặc đầm không đủ, gây rỗ, phải xử lý lại.' },
      { num: 193, text: 'Lắp ống, đi dây điện sai bản vẽ, sai cao độ, phải tháo ra làm lại.' },
      { num: 194, text: 'Chống thấm, trát không vệ sinh bề mặt, không chờ đủ thời gian theo hướng dẫn, gây bong tróc, thấm dột.' },
    ],
  },
  {
    id: 'N2-STT15',
    group: 2,
    stt: 15,
    title: 'Tự ý nghỉ việc, bỏ ca làm không có lý do chính đáng',
    crossGroupLabel: 'Nhóm 2 / Nhóm 1',
    scope: 'both',
    defaultCategory: 'curfew',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Nghỉ không phép dưới 05 ngày/tháng: Kéo dài thời hạn nâng lương không quá 06 tháng; ngày nghỉ không phép không tính công',
    repeatOffensePenalty: 'Đủ 05 ngày cộng dồn trong 30 ngày hoặc 20 ngày/365 ngày: Nhóm 1 – Sa thải (Điều 38.8)',
    notes: [
      'Lý do chính đáng chỉ gồm: thiên tai, hỏa hoạn, bản thân hoặc người thân ốm đau có xác nhận của cơ sở y tế. Vẫn phải báo ngay cho Tiểu đội trưởng. Nghỉ ốm không có giấy → bị trừ vào ngày phép/ngày nghỉ không lương hoặc coi là tự ý bỏ việc.',
    ],
    penalties: [
      'Nghỉ không phép dưới 05 ngày cộng dồn/tháng hoặc dưới 20 ngày cộng dồn/năm: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.2.46, 2.53).',
      'Nghỉ không phép đủ 05 ngày cộng dồn trong 30 ngày, hoặc 20 ngày cộng dồn trong 365 ngày: Nhóm 1 – Sa thải (Điều 38.8).',
      'Ngày nghỉ không phép không tính công.',
    ],
    situations: [
      { num: 200, text: 'Không đi làm, không gọi báo Tiểu đội trưởng, không xin phép.' },
      { num: 201, text: 'Vẫn tự nghỉ khi xin nghỉ nhưng Tiểu đội trưởng chưa đồng ý.' },
      { num: 202, text: 'Tự ý đổi ca, bỏ ca khi cấp trên chưa đồng ý.' },
      { num: 203, text: 'Xin nghỉ ốm nhưng không có giấy khám bệnh; hoặc lấy lý do ốm để về quê, đi làm chỗ khác.' },
      { num: 204, text: 'Nghỉ không phép rải rác nhiều ngày trong tháng (VD: tuần này 2 ngày, tuần sau 2 ngày).' },
      { num: 205, text: 'Nghỉ liên tục từ 05 ngày không lý do, không liên lạc được.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT16',
    group: 2,
    stt: 16,
    title: 'Đưa thông tin, hình ảnh nội bộ lên mạng xã hội; nói chuyện với báo chí nhân danh Công ty',
    crossGroupLabel: 'Nhóm 2 / Nhóm 1',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Lần đầu: Trừ 500.000đ Thưởng YTCLCV, yêu cầu gỡ bài/xin lỗi (tung tin sai sự thật gây hậu quả nghiêm trọng: Nhóm 1 – Sa thải)',
    repeatOffensePenalty: 'Tái phạm: Trừ 1.000.000đ/lần; ảnh hưởng nghiêm trọng uy tín Công ty: Nhóm 1 – Sa thải',
    notes: [
      'Chụp ảnh, quay video sự cố; đăng bảng lương, thông báo nội bộ; trả lời báo chí → xem tình huống số 76–78 (STT 10).',
      'Đăng thông tin nội bộ thông thường → Nhóm 2. Tung tin sai sự thật, làm mất uy tín Công ty, hoặc làm lộ bí mật kinh doanh (bản vẽ, hồ sơ, số liệu) → Nhóm 1.',
    ],
    penalties: [
      'Đăng/cung cấp thông tin nội bộ thông thường: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.2.14, 2.50). Đề xuất: lần đầu trừ 500.000đ Thưởng YTCLCV; tái phạm trừ 1.000.000đ/lần.',
      'Tung tin sai sự thật, ảnh hưởng nghiêm trọng đến uy tín Công ty, hoặc cung cấp thông tin cho báo chí gây hậu quả nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.11.5, 11.18).',
      'Yêu cầu gỡ bài, xin lỗi; bồi thường thiệt hại (nếu có).',
    ],
    situations: [
      { num: 206, text: 'Viết bài, bình luận chê bai Công ty, cán bộ lãnh đạo trên mạng xã hội.', isKtx: true },
      { num: 207, text: 'Tung tin Công ty nợ lương, bỏ trốn khi chưa có thông tin chính thức.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT17',
    group: 2,
    stt: 17,
    title: 'Không hợp tác khi bị hỏi, lập biên bản; khai sai sự thật',
    crossGroupLabel: 'Nhóm 2 / Nhóm 1',
    scope: 'ktx',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Lần đầu: Trừ 500.000đ Thưởng YTCLCV; mời người làm chứng ký xác nhận biên bản nếu CN từ chối ký',
    repeatOffensePenalty: 'Tái phạm / khai sai gây thiệt hại đặc biệt nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.11.14)',
    notes: [
      'CN có quyền tự bào chữa hoặc nhờ người bào chữa trong 10 ngày kể từ khi lập biên bản. Giải trình thật, nêu lý do chính đáng không phải là vi phạm. Nếu CN không chịu ký biên bản thì cấp trên mời người làm chứng ký.',
    ],
    penalties: [
      'Không hợp tác, quanh co, không ký biên bản, khai sai: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.2.7, 2.27, 2.55). Đề xuất: lần đầu trừ 500.000đ Thưởng YTCLCV.',
      'Khai sai gây thiệt hại đặc biệt nghiêm trọng đến tài sản, lợi ích Công ty: Nhóm 1 – Sa thải (Điều 38.11.14).',
    ],
    situations: [
      { num: 208, text: 'Không chịu ký, bỏ đi khi bị lập biên bản vi phạm.', isKtx: true },
      { num: 209, text: 'Cố tình không đến, từ chối trả lời khi được Công ty mời làm việc.', isKtx: true },
      { num: 210, text: 'Cố tình nói dối, đổ lỗi cho người khác khi bị hỏi về vụ mất vật tư.', isKtx: true },
      { num: 211, text: 'Nhờ người khác khai giúp để che giấu lỗi của mình.', isKtx: true },
      { num: 212, text: 'Cãi chày, cãi cối dù đã có hình ảnh, camera, người làm chứng.', isKtx: true },
    ],
  },
  {
    id: 'N2-STT18',
    group: 2,
    stt: 18,
    title: 'Làm việc riêng trong giờ làm',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Lần đầu: Trừ 500.000đ Thưởng YTCLCV; bồi thường nếu làm hỏng tài sản',
    repeatOffensePenalty: 'Tái phạm: Trừ 1.000.000đ/lần vi phạm; kéo dài thời hạn nâng lương không quá 06 tháng',
    notes: [
      'Nghiêm cấm chơi game điện tử trên máy tính của Công ty vào bất cứ lúc nào.',
      'Làm đồ riêng, nhận làm "ngoài", dùng xe, máy, dụng cụ hoặc cho người ngoài mượn tài sản của Công ty → xem tình huống số 25–27 (STT 2).',
      'Lấy dụng cụ, vật tư mang về nhà, đem bán, cầm cố → Nhóm 1 (STT 1).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 36.2.4, 2.12): Kéo dài thời hạn nâng lương không quá 06 tháng.',
      'Đề xuất: Vi phạm lần đầu: Trừ 500.000đ Thưởng YTCLCV; tái phạm: Trừ 1.000.000đ/lần vi phạm.',
      'Trả tiền sử dụng điện thoại Công ty cho việc riêng; bồi thường nếu làm hỏng tài sản (STT 12).',
    ],
    situations: [
      { num: 213, text: 'Bỏ việc được giao để chơi game, xem phim, làm việc riêng trong giờ làm việc.' },
      { num: 214, text: 'Cho người khác mượn máy tính của Công ty để dùng việc riêng.' },
    ],
  },
  {
    id: 'N2-STT19',
    group: 2,
    stt: 19,
    title: 'Tiểu đội trưởng không quản lý CNCH thuộc phạm vi quản lý, không giải quyết việc, trù dập',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'record',
    firstOffensePenalty: 'Theo Quy định Nội bộ chung (Điều 37): Cách chức; bồi thường thiệt hại (nếu có)',
    repeatOffensePenalty: 'Gây thiệt hại đặc biệt nghiêm trọng hoặc đe dọa gây thiệt hại: Nhóm 1 – Sa thải (Điều 38)',
    notes: [
      'Gây thiệt hại đặc biệt nghiêm trọng về tài sản hoặc đe dọa gây thiệt hại → Sa thải (Nhóm 1), không chỉ cách chức.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 37): Cách chức.',
      'Gây thiệt hại đặc biệt nghiêm trọng về tài sản, lợi ích Công ty hoặc đe dọa gây thiệt hại: Sa thải (Điều 38).',
      'Bồi thường thiệt hại (nếu có).',
      'Tùy vào mức độ vi phạm và hậu quả của sự việc mà xét lỗi.',
    ],
    situations: [
      { num: 215, text: 'Nhận được báo cáo, xin chỉ thị khẩn của CN (máy hỏng, thiếu vật tư) nhưng để đó không giải quyết, gây chậm tiến độ, hư hỏng.' },
      { num: 216, text: 'Không quản chặt tổ viên, để CN tự ý lấy vật tư, gây thiệt hại cho Công ty.' },
      { num: 217, text: 'Cố ý trù dập CN bất đồng ý kiến: giao việc nặng, không cho học hỏi, không xét nâng bậc.' },
      { num: 218, text: 'Thiên vị người thân, đồng hương, đối xử không công bằng với CN trong Tổ.' },
    ],
  },

  // =========================================================================
  // NHÓM 3 — LỖI NHỎ (20 STT)
  // =========================================================================
  {
    id: 'N3-STT1',
    group: 3,
    stt: 1,
    title: 'Chấm công sai, đi muộn/về sớm không xin phép (lần đầu)',
    scope: 'site',
    defaultCategory: 'curfew',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở; không trả lương số giờ đi muộn/về sớm',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần (N3-STT2); 03 lần cùng lỗi trong tháng: Kéo dài thời hạn nâng lương không quá 06 tháng',
    notes: [
      'Không đi làm cả ngày nhưng tự chấm hoặc nhờ người chấm công hộ để được tính lương → gian lận (Nhóm 1, xem tình huống số 7).',
    ],
    penalties: [
      'Vi phạm lần đầu: Nhắc nhở.',
      'Không được trả tiền lương số giờ đi muộn, về sớm.',
    ],
    situations: [
      { num: 144, text: 'Đến công trường trễ giờ bắt đầu ca mà không báo trước cho Tiểu đội trưởng.' },
      { num: 145, text: 'Tự ý rời công trường trước giờ tan ca (về KTX, đi việc riêng) mà không xin phép.' },
      { num: 146, text: 'Nghỉ giữa giờ, ăn trưa quá thời gian quy định hoặc rời vị trí đi việc riêng rồi quay lại không báo Tiểu đội trưởng.' },
      { num: 147, text: 'Đã xin cán bộ quản lý đi muộn nhưng quên tạo yêu cầu trên ILVG, dẫn đến lỗi công.' },
      { num: 148, text: 'Có đi làm nhưng quên chấm công hoặc chấm sai giờ, sai vị trí và không báo Tiểu đội trưởng để điều chỉnh.' },
    ],
  },
  {
    id: 'N3-STT2',
    group: 3,
    stt: 2,
    title: 'Chấm công sai, đi muộn/về sớm không xin phép (tái phạm)',
    scope: 'site',
    defaultCategory: 'curfew',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Trừ 100.000đ Thưởng YTCLCV/lần; không trả lương số giờ đi muộn/về sớm',
    repeatOffensePenalty: 'Vi phạm 03 lần cùng một lỗi trong tháng: Kéo dài thời hạn nâng lương không quá 06 tháng',
    notes: [
      'Cùng một lỗi lặp lại 03 lần trong tháng → bị xử lý nặng hơn (kéo dài thời hạn nâng lương không quá 06 tháng).',
    ],
    penalties: [
      'Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Không được trả tiền lương số giờ đi muộn, về sớm.',
      'Vi phạm 03 lần cùng một lỗi trong tháng: Kéo dài thời hạn nâng lương không quá 06 tháng.',
    ],
    situations: [
      { num: 149, text: 'Tiếp tục đi muộn nhiều lần trong tháng dù đã bị nhắc nhở, lập biên bản.' },
      { num: 150, text: 'Thường xuyên về sớm trước giờ tan ca dù đã được Tiểu đội trưởng nhắc nhở.' },
      { num: 151, text: 'Nhiều lần quên chấm công rồi đề nghị bổ sung công dù đã được nhắc.' },
      { num: 152, text: 'Tiếp tục nghỉ giữa giờ quá thời gian quy định dù đã bị nhắc.' },
    ],
  },
  {
    id: 'N3-STT3',
    group: 3,
    stt: 3,
    title: 'Không mặc đúng đồng phục/BHLĐ (lần đầu)',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở; yêu cầu bổ sung BHLĐ ngay',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần + không cho vào công trường (N3-STT4); 03 lần/tháng: Chậm nâng lương tối đa 06 tháng',
    notes: [
      'Bán, cầm cố đồ bảo hộ lao động được cấp → Nhóm 1 (xem tình huống số 1, 2).',
    ],
    penalties: [
      'Vi phạm lần đầu: Nhắc nhở; yêu cầu bổ sung BHLĐ ngay.',
    ],
    situations: [
      { num: 153, text: 'Đội mũ bảo hộ nhưng không cài quai, hoặc đội mũ không phải loại được cấp.' },
      { num: 154, text: 'Đi dép lê, dép tổ ong thay cho giày bảo hộ khi vào công trường.' },
      { num: 155, text: 'Không mặc áo phản quang, đồng phục Công ty; mặc quần đùi, áo ba lỗ khi làm việc.' },
      { num: 156, text: 'Không đeo găng tay, kính, khẩu trang khi làm các việc bắt buộc phải có (mài, cắt, trộn vữa).' },
      { num: 157, text: 'Tự cắt, sửa đồ bảo hộ lao động, dùng đồ đã hỏng (mũ nứt, giày rách) mà không đề nghị cấp đổi.' },
      { num: 158, text: 'Cho người khác mượn đồ bảo hộ lao động được cấp.' },
    ],
  },
  {
    id: 'N3-STT4',
    group: 3,
    stt: 4,
    title: 'Không mặc đúng đồng phục/BHLĐ (tái phạm)',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần; không được vào công trường, không tính công ngày vi phạm',
    repeatOffensePenalty: 'Vi phạm 03 lần cùng một lỗi trong tháng: Kéo dài thời hạn nâng lương không quá 06 tháng',
    notes: [
      'Cùng một lỗi lặp lại 03 lần trong tháng → bị xử lý nặng hơn.',
    ],
    penalties: [
      'Tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Không được vào công trường làm việc, không tính công ngày vi phạm.',
      'Vi phạm 03 lần cùng một lỗi trong tháng: Kéo dài thời hạn nâng lương không quá 06 tháng.',
    ],
    situations: [
      { num: 159, text: 'Tiếp tục không mang giày bảo hộ hôm sau dù đã bị nhắc nhở, lập biên bản vì đi dép lê.' },
      { num: 160, text: 'Nhiều lần bị nhắc nhưng vẫn không cài quai mũ, không mặc áo phản quang.' },
      { num: 161, text: 'Vẫn không đeo kính khi mài ở các lần kiểm tra sau dù đã bị nhắc.' },
      { num: 162, text: 'Thường xuyên tháo bỏ đồ bảo hộ khi không có cán bộ kiểm tra.' },
      { num: 163, text: 'Bị ghi nhận từ 02 lần trở lên trong 01 tháng vi phạm đồng phục, bảo hộ lao động (cùng loại hành vi; lần đầu đã bị nhắc nhở).' },
    ],
  },
  {
    id: 'N3-STT5',
    group: 3,
    stt: 5,
    title: 'Vi phạm vệ sinh môi trường (trách nhiệm Tiểu đội trưởng)',
    scope: 'site',
    defaultCategory: 'hygiene',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Lần đầu: Nhắc nhở; yêu cầu thu dọn vệ sinh ngay',
    repeatOffensePenalty: 'Tái phạm lần đầu trừ 20.000đ–50.000đ; tái phạm từ lần 2 trở đi trừ 100.000đ/lần',
    notes: [
      'Lỗi này xử lý Tiểu đội trưởng – người chịu trách nhiệm khu vực Tổ thi công. Cá nhân CN đổ rác, đi vệ sinh sai nơi quy định → Nhóm 3 (STT 6).',
    ],
    penalties: [
      'Giáo, ván khuôn, vật tư bừa bãi; thi công gây bụi: Lần đầu nhắc nhở; tái phạm lần đầu trừ 50.000đ; tái phạm từ lần 2 trở đi trừ 100.000đ/lần (áp dụng cho từng hành vi).',
      'Vứt rác không đúng nơi quy định: Lần đầu nhắc nhở; tái phạm lần đầu trừ 20.000đ; tái phạm từ lần 2 trở đi trừ 100.000đ/lần.',
    ],
    situations: [
      { num: 164, text: 'Để ván khuôn sau khi tháo ngổn ngang trên sàn, không xếp về bãi tập kết.' },
      { num: 165, text: 'Để giáo tháo ra vứt rải rác các tầng, không thu gom, xếp theo chủng loại.' },
      { num: 166, text: 'Tập kết gạch, xi măng, thép bừa bãi, chắn lối đi, đường xe chạy trên công trường.' },
      { num: 167, text: 'Để CN trong Tổ cắt gạch bằng máy cắt khô không có nước, xả bỏ không có máy, làm bụi bay khắp sàn.' },
      { num: 168, text: 'Đào đất, tập kết đất để vương vãi trên mặt bằng, đường nội bộ, gây bụi, không quét dọn.' },
      { num: 169, text: 'Vứt hoặc để Tổ vứt hộp cơm, chai nước, vỏ bao bì tại sàn thi công, cầu thang thay vì thùng rác.' },
    ],
  },
  {
    id: 'N3-STT6',
    group: 3,
    stt: 6,
    title: 'Vệ sinh không đúng nơi quy định',
    scope: 'ktx',
    defaultCategory: 'hygiene',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Trừ 20.000đ Thưởng YTCLCV/lần vi phạm; yêu cầu dọn dẹp khắc phục ngay',
    repeatOffensePenalty: 'Tái phạm nhiều lần: Lập biên bản tăng mức trừ thưởng / chuyển xử lý Nhóm 2 nếu lặp lại 3 lần/tháng',
    notes: [],
    penalties: [
      'Trừ 20.000đ Thưởng YTCLCV/lần vi phạm.',
    ],
    situations: [
      { num: 170, text: 'Tiểu tiện, đi vệ sinh không đúng nơi quy định trong công trường, KTX.', isKtx: true },
      { num: 171, text: 'Dọn rác thải xây dựng nhưng đổ ra mép đường nội bộ, khu đất trống, ngoài hàng rào thay vì bãi tập kết.' },
      { num: 172, text: 'Rửa dụng cụ, đổ nước vữa, nước thải bê tông, dầu thải xuống cống, mương, đất tự nhiên.' },
      { num: 173, text: 'Bỏ rác sinh hoạt vào khu chứa vật tư, hoặc không phân loại rác (rác sinh hoạt, rác xây dựng, rác nguy hại như giẻ dính dầu, vỏ thùng sơn).', isKtx: true },
      { num: 174, text: 'Để lại vữa, đầu mẩu thép, gạch vỡ tại vị trí làm việc khi hết ca thay vì thu gom về điểm tập kết.' },
    ],
  },
  {
    id: 'N3-STT7',
    group: 3,
    stt: 7,
    title: 'Không tham gia đào tạo, huấn luyện ATLĐ/PCCN/VSMT định kỳ',
    scope: 'ktx',
    defaultCategory: 'fire_safety',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Trừ 100.000đ Thưởng YTCLCV/lần; bắt buộc hoàn thành đào tạo/diễn tập trước khi tiếp tục làm việc',
    repeatOffensePenalty: 'Tái phạm 03 lần/tháng hoặc cố tình chống đối: Chuyển xử lý Nhóm 2',
    notes: [
      'Nhờ người khác điểm danh, ký tên hoặc làm bài kiểm tra hộ → Nhóm 1 (xem tình huống số 9).',
    ],
    penalties: [
      'Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Bắt buộc hoàn thành đào tạo trước khi được tiếp tục làm việc.',
    ],
    situations: [
      { num: 175, text: 'Có tên trong danh sách huấn luyện ATLĐ định kỳ nhưng không đến, không báo lý do.' },
      { num: 176, text: 'Điểm danh xong rồi bỏ về hoặc ngồi ngủ, không làm bài kiểm tra cuối buổi huấn luyện.' },
      { num: 177, text: 'Tham gia huấn luyện nhưng không đạt bài kiểm tra, không đăng ký học và thi lại theo thông báo.' },
      { num: 178, text: 'Vắng mặt buổi diễn tập PCCC, sơ tán khẩn cấp của dự án, KTX.', isKtx: true },
      { num: 179, text: 'Không tham gia buổi nhắc nhở an toàn đầu ca mà vào làm việc luôn.' },
    ],
  },
  {
    id: 'N3-STT8',
    group: 3,
    stt: 8,
    title: 'Ngủ trong giờ làm việc',
    crossGroupLabel: 'Nhóm 3 / Nhóm 2 / Nhóm 1',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Lần đầu, chưa gây thiệt hại: Khiển trách bằng văn bản / Nhắc nhở (Điều 35.2)',
    repeatOffensePenalty: 'Tái phạm: Nhóm 2 – Trừ 500.000đ / Chậm nâng lương 06 tháng; Gây thiệt hại nghiêm trọng: Nhóm 1 – Sa thải',
    notes: [
      'Ngủ lần đầu, chưa gây thiệt hại → Nhóm 3. Tái phạm → Nhóm 2. Ngủ gây thiệt hại nghiêm trọng (mất vật tư giá trị lớn, tai nạn) → Nhóm 1 (xem tình huống số 32, 34). Giờ nghỉ trưa được nghỉ theo quy định.',
    ],
    penalties: [
      'Lần đầu, chưa gây thiệt hại: Nhóm 3 – Khiển trách bằng văn bản (Điều 35.2). Đề xuất: Nhắc nhở.',
      'Tái phạm: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.1). Đề xuất: trừ 500.000đ Thưởng YTCLCV.',
      'Gây thiệt hại nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.10.7).',
      'Bồi thường thiệt hại (nếu có).',
    ],
    situations: [
      { num: 219, text: 'Nằm ngủ trên sàn, trên giàn giáo, trong kho trong giờ làm.' },
      { num: 220, text: 'Ngủ gật tại vị trí làm việc khi đang trực.' },
      { num: 221, text: 'Tiếp tục ngủ trong giờ làm dù đã bị nhắc, lập biên bản vì ngủ trong giờ làm.' },
    ],
  },
  {
    id: 'N3-STT9',
    group: 3,
    stt: 9,
    title: 'Sử dụng điện thoại sai quy định',
    crossGroupLabel: 'Nhóm 3 / Nhóm 2',
    scope: 'site',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.3, 35.4, 35.9)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Nhóm 2 (Điều 36.1)',
    notes: [
      'Nghe điện thoại liên quan trực tiếp đến công việc, hoặc có tin khẩn (phải xin lỗi người đối diện trước khi nghe) → không vi phạm.',
      'Cầm điện thoại khi đang lái xe, vận hành máy, làm việc trên cao → xem tình huống số 35 (STT 3).',
    ],
    penalties: [
      'Vi phạm lần đầu: Nhóm 3 – Khiển trách bằng văn bản (Điều 35.3, 35.4, 35.9). Đề xuất: Nhắc nhở.',
      'Tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm; tái phạm khi chưa hết thời hạn xóa kỷ luật: Nhóm 2 (Điều 36.1).',
      'Dùng điện thoại khi đang vận hành thiết bị, làm việc trên cao: xử lý theo tình huống số 35 (STT 3).',
    ],
    situations: [
      { num: 222, text: 'Để chuông điện thoại kêu to khi đang họp, đang huấn luyện, đang nói chuyện với khách.' },
      { num: 223, text: 'Vừa làm việc vừa nghe, nhắn tin, lướt Zalo, Facebook, TikTok.' },
      { num: 224, text: 'Gọi điện thoại riêng nhiều lần, nói chuyện lâu trong giờ làm.' },
      { num: 225, text: 'Vẫn nghe điện thoại không xin lỗi khi đang họp, đang nói chuyện với khách.' },
    ],
  },
  {
    id: 'N3-STT10',
    group: 3,
    stt: 10,
    title: 'Cẩu thả, bất cẩn, thiếu trách nhiệm khi làm việc',
    crossGroupLabel: 'Nhóm 3 / Nhóm 2 / Nhóm 1',
    scope: 'site',
    defaultCategory: 'property_damage',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Chưa gây thiệt hại: Nhắc nhở (tái phạm trừ 100.000đ); gây thiệt hại không nghiêm trọng: Nhóm 2 – trừ 500.000đ + bồi thường',
    repeatOffensePenalty: 'Gây thiệt hại nghiêm trọng (>10 tháng lương tối thiểu vùng): Nhóm 1 – Sa thải + bồi thường thiệt hại',
    notes: [
      'Chưa gây thiệt hại → Nhóm 3. Gây thiệt hại không nghiêm trọng (không quá 10 tháng lương tối thiểu vùng) → Nhóm 2. Gây thiệt hại nghiêm trọng (trên 10 tháng lương tối thiểu vùng) → Nhóm 1 (Điều 39).',
    ],
    penalties: [
      'Chưa gây thiệt hại: Nhóm 3 – Khiển trách bằng văn bản (Điều 35.14, 35.22). Đề xuất: Nhắc nhở; tái phạm trừ 100.000đ Thưởng YTCLCV.',
      'Gây thiệt hại không nghiêm trọng: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.1). Đề xuất: trừ 500.000đ Thưởng YTCLCV.',
      'Gây thiệt hại nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.10.9, 38.12).',
      'Bồi thường thiệt hại theo STT 12 (Nhóm 2).',
    ],
    situations: [
      { num: 226, text: 'Cắt ván, đo sai kích thước vì không kiểm tra lại, phải làm lại.' },
      { num: 227, text: 'Xếp vật liệu không chắc chắn, đổ gây hỏng vật tư.' },
      { num: 228, text: 'Ghi sai số lượng khi nhập, xuất vật tư, báo cáo.' },
      { num: 229, text: 'Không tuân thủ quy trình, hướng dẫn làm việc, ảnh hưởng chất lượng công việc.' },
      { num: 230, text: 'Làm hờ hững, bỏ mặc để xảy ra thiệt hại lớn về tài sản của Công ty.' },
    ],
  },
  {
    id: 'N3-STT11',
    group: 3,
    stt: 11,
    title: 'Ở lại/quay lại nơi làm việc ngoài giờ; tự ý vào khu vực khác, dùng máy của người khác',
    scope: 'site',
    defaultCategory: 'curfew',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.5)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Ở lại hoặc quay lại để làm việc có sự phê duyệt của cán bộ quản lý → không vi phạm. Vào khu vực khác để lấy vật tư → Nhóm 1 (xem tình huống số 15, STT 1).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.5): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 231, text: 'Hết giờ vẫn nán lại công trường ngồi chơi, nằm nghỉ mà không có lệnh.' },
      { num: 232, text: 'Quay lại công trường buổi tối, giờ nghỉ khi không có việc và chưa xin phép.' },
      { num: 233, text: 'Tự ý vào kho, văn phòng, bộ phận khác khi chưa báo người quản lý.' },
      { num: 234, text: 'Tự ý lấy, dùng máy khoan, máy cắt, xe của Tổ khác khi chưa được đồng ý.' },
    ],
  },
  {
    id: 'N3-STT12',
    group: 3,
    stt: 12,
    title: 'Hỏi, bàn tán, tiết lộ mức lương, thu nhập',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.6)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Thông tin về lương, thưởng là thông tin mật của Công ty. Chụp, gửi bảng lương, bảng thưởng ra ngoài hoặc lên mạng xã hội → xem tình huống số 78 (STT 10).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.6): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 235, text: 'Khoe mức lương, thưởng của mình cho cả Tổ biết.' },
      { num: 236, text: 'Đi hỏi lương, thưởng của đồng nghiệp rồi đem so sánh, bàn tán.' },
      { num: 237, text: 'Đọc công khai lương từng người trong cuộc họp Tổ.' },
    ],
  },
  {
    id: 'N3-STT13',
    group: 3,
    stt: 13,
    title: 'Khai báo thông tin cá nhân không trung thực; không báo khi thay đổi hồ sơ cá nhân',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.7, 35.8); yêu cầu cập nhật hồ sơ ngay',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển Nhóm 2 (khai gian dối tuyển dụng/giấy tờ giả → Nhóm 1)',
    notes: [
      'Khai gian dối làm ảnh hưởng đến việc tuyển dụng → Công ty có quyền chấm dứt HĐLĐ. Làm giả bằng cấp, giấy tờ → xem tình huống số 11, 13 (STT 1).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.7, 35.8): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 238, text: 'Khai sai tuổi, quê quán, trình độ để được nhận vào làm.' },
      { num: 239, text: 'Không khai đúng tình trạng sức khỏe khi vào làm.' },
      { num: 240, text: 'Đổi số điện thoại, nơi ở nhưng không báo, Tiểu đội trưởng và Nhân sự không liên lạc được.', isKtx: true },
      { num: 241, text: 'Đổi CCCD, tài khoản ngân hàng mà không báo Nhân sự, lương bị chuyển nhầm.', isKtx: true },
    ],
  },
  {
    id: 'N3-STT14',
    group: 3,
    stt: 14,
    title: 'Tác phong, thái độ, xưng hô không đúng; thiếu nghiêm túc trong giờ làm',
    scope: 'both',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.9, 35.13)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Cách xưng hô: cấp trên nhỏ tuổi hơn hoặc bằng tuổi → hai bên xưng "Tôi", gọi nhau "Anh/chị". Cấp trên lớn tuổi hơn → xưng "Tôi" hoặc "Anh/chị", gọi cấp dưới là "Anh/chị" hoặc "Em".',
      'Chửi bới, lăng mạ → Nhóm 1 (STT 8). Cãi vã, to tiếng → Nhóm 2 (STT 2).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.9, 35.13): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 242, text: 'Không chào hỏi khi gặp khách, đồng nghiệp, cấp trên.' },
      { num: 243, text: 'Xưng hô trống không, "mày – tao" với đồng nghiệp, cấp trên.', isKtx: true },
      { num: 244, text: 'Đầu tóc, quần áo luộm thuộm, người bẩn khi đi làm hoặc tiếp khách.' },
      { num: 245, text: 'Tụ tập nói chuyện, cười đùa to, trêu ghẹo nhau trong giờ làm.' },
      { num: 246, text: 'Đi lại, làm việc lề mề, uể oải, đứng ngồi không đúng tư thế khi đang làm việc.' },
    ],
  },
  {
    id: 'N3-STT15',
    group: 3,
    stt: 15,
    title: 'Vi phạm quy định thẻ nhân viên, kiểm soát ra vào, bảng chấm công',
    crossGroupLabel: 'Nhóm 3 / Nhóm 2 / Nhóm 1',
    scope: 'both',
    defaultCategory: 'curfew',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Quên/mất thẻ, không quẹt thẻ: Nhắc nhở (tái phạm trừ 100.000đ + đền chi phí làm thẻ); quẹt/ký thay: Nhóm 2 – trừ 500.000đ',
    repeatOffensePenalty: 'Tái phạm trừ 100.000đ–500.000đ; mất thẻ không báo gây thiệt hại nghiêm trọng hoặc chấm công hộ trục lợi: Nhóm 1 – Sa thải',
    notes: [
      'Quên/mất thẻ, không quẹt thẻ, sửa công không sai lệch → Nhóm 3. Quẹt thẻ, ký thay người khác để điểm danh → Nhóm 2.',
      'Nhờ chấm công hộ để được tính công không đúng thực tế → Nhóm 1 (xem tình huống số 7, STT 1).',
      'Mất thẻ không báo, bị người khác dùng gây thiệt hại nghiêm trọng → Nhóm 1. Mất thẻ phải đền chi phí làm thẻ mới.',
    ],
    penalties: [
      'Quên/mất thẻ, không quẹt thẻ, sửa bảng chấm công không sai lệch: Nhóm 3 – Khiển trách bằng văn bản (Điều 35.10, 35.12). Đề xuất: Nhắc nhở; tái phạm trừ 100.000đ Thưởng YTCLCV/lần.',
      'Quẹt thẻ, ký thay người khác để điểm danh: Nhóm 2 – Kéo dài thời hạn nâng lương không quá 06 tháng (Điều 36.2.39). Đề xuất: trừ 500.000đ Thưởng YTCLCV.',
      'Mất thẻ không báo cáo, để người khác dùng gây thiệt hại nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.10.12).',
      'Mất thẻ: đền chi phí làm thẻ mới.',
    ],
    situations: [
      { num: 247, text: 'Quên mang thẻ nhân viên, bảng tên khi vào công trường.' },
      { num: 248, text: 'Làm mất thẻ nhưng không báo ngay bộ phận hành chính/nhân sự.' },
      { num: 249, text: 'Đi qua cổng kiểm soát nhưng không quẹt thẻ/vân tay.' },
      { num: 250, text: 'Cho bạn, đồng nghiệp mượn thẻ để vào cổng, hoặc quẹt thẻ, ký hộ để điểm danh.', isKtx: true },
    ],
  },
  {
    id: 'N3-STT16',
    group: 3,
    stt: 16,
    title: 'Dẫn người ngoài vào Công ty, công trường, KTX khi chưa được phép',
    scope: 'ktx',
    defaultCategory: 'curfew',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.11); yêu cầu mời người ngoài rời khỏi KTX ngay',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Tất cả khách phải đăng ký họ tên ở cổng/quầy lễ tân; không để khách tự đi lại trong khu làm việc. Cho người lạ, xe chở vật tư ra vào không có giấy tờ → Nhóm 1 (xem tình huống số 47, STT 5).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.11): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 251, text: 'Dẫn người quen vào công trường chơi, tham quan, xin việc mà không đăng ký ở cổng.' },
      { num: 252, text: 'Cho người nhà vào ngủ lại KTX khi chưa được phép.', isKtx: true },
      { num: 253, text: 'Cho người bán hàng rong, thợ ngoài vào công trường làm việc riêng.' },
      { num: 254, text: 'Để khách đến thăm tự do đi lại trong khu làm việc, không có người hướng dẫn.', isKtx: true },
      { num: 255, text: 'Mở cửa, cổng cho người không có thẻ đi vào.', isKtx: true },
    ],
  },
  {
    id: 'N3-STT17',
    group: 3,
    stt: 17,
    title: 'Không báo ngay tai nạn, sự cố, nguy cơ mất an toàn, máy móc hư hỏng',
    scope: 'both',
    defaultCategory: 'fire_safety',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.27)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (cố tình che giấu → Nhóm 1 STT 7)',
    notes: [
      'Phải báo ngay cho Tiểu đội trưởng và cán bộ lãnh đạo mọi trường hợp có nguy cơ gây thương tích, thiệt hại, hỏa hoạn. Cố tình giấu để che lỗi → xem STT 7 (bao che). Đã gây hậu quả nghiêm trọng → xem xét Nhóm 1/Nhóm 2.',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.27): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 256, text: 'Bị thương nhẹ khi làm việc nhưng giấu, không báo.' },
      { num: 257, text: 'Làm hỏng máy, làm rơi vỡ thiết bị nhưng im lặng, để người sau dùng.', isKtx: true },
      { num: 258, text: 'Thấy dây điện hở, giàn giáo lỏng, nguy cơ cháy nhưng không báo.', isKtx: true },
      { num: 259, text: 'Thấy đồng nghiệp bị tai nạn nhưng không báo, không gọi giúp đỡ.' },
      { num: 260, text: 'Phát hiện mất vật tư, thiết bị nhưng không báo.', isKtx: true },
    ],
  },
  {
    id: 'N3-STT18',
    group: 3,
    stt: 18,
    title: 'Không đi khám sức khỏe định kỳ; giấu bệnh truyền nhiễm',
    crossGroupLabel: 'Nhóm 3 / Nhóm 1',
    scope: 'ktx',
    defaultCategory: 'hygiene',
    defaultSeverity: 'warning',
    firstOffensePenalty: 'Không đi khám/không báo bệnh truyền nhiễm: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.19); cách ly/đi khám ngay',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; cố tình giấu bệnh lây nhiễm cao gây nguy cơ nghiêm trọng: Nhóm 1 – Sa thải (Điều 38.11.16)',
    notes: [
      'Không đi khám, không báo bệnh truyền nhiễm ảnh hưởng cộng đồng → Nhóm 3. Cố tình giấu bệnh lây nhiễm cao, có thể ảnh hưởng nghiêm trọng đến sức khỏe, tính mạng người khác → Nhóm 1 (xem tình huống số 14, STT 1).',
    ],
    penalties: [
      'Không đi khám sức khỏe định kỳ, không báo bệnh truyền nhiễm: Nhóm 3 – Khiển trách bằng văn bản (Điều 35.19). Đề xuất: Nhắc nhở; tái phạm trừ 100.000đ Thưởng YTCLCV/lần.',
      'Giấu bệnh lây nhiễm cao, có khả năng ảnh hưởng nghiêm trọng đến sức khỏe, tính mạng người khác: Nhóm 1 – Sa thải (Điều 38.11.16).',
    ],
    situations: [
      { num: 261, text: 'Có tên trong danh sách khám sức khỏe định kỳ nhưng không đi, không báo lý do.' },
      { num: 262, text: 'Tự bỏ về giữa buổi khám sức khỏe.' },
      { num: 263, text: 'Mắc bệnh dễ lây (lao, thủy đậu, sởi, đau mắt đỏ...) nhưng vẫn đi làm, ở chung KTX, không báo.', isKtx: true },
      { num: 264, text: 'Nghi mắc bệnh dễ lây nhưng không đi khám, không báo Tiểu đội trưởng.', isKtx: true },
    ],
  },
  {
    id: 'N3-STT19',
    group: 3,
    stt: 19,
    title: 'Dùng, bảo quản dụng cụ, thiết bị sai quy định; không tiết kiệm, giữ gìn tài sản',
    scope: 'ktx',
    defaultCategory: 'property_damage',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.24, 35.25)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Làm hư hỏng, thất thoát vật tư vượt định mức → Nhóm 2 (xem STT 10, 11). Tự ý mang về nhà → Nhóm 1 (xem tình huống số 1, STT 1).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.24, 35.25): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 265, text: 'Để dụng cụ, máy móc bừa bãi, không trả về đúng chỗ sau khi dùng.' },
      { num: 266, text: 'Dùng kìm làm búa, dùng dụng cụ sai mục đích.' },
      { num: 267, text: 'Mở nước, bật đèn, quạt, máy cả ngày không tắt khi không dùng.', isKtx: true },
      { num: 268, text: 'Cắt vật tư dư thừa, bỏ phí vật tư không cần thiết.' },
      { num: 269, text: 'Không che đậy, bảo quản máy móc, thiết bị khi hết ca.' },
    ],
  },
  {
    id: 'N3-STT20',
    group: 3,
    stt: 20,
    title: 'Báo cáo sai người, không kịp thời; không phản hồi thông tin; tự ý dán, gỡ, sửa thông báo',
    scope: 'ktx',
    defaultCategory: 'other',
    defaultSeverity: 'reminder',
    firstOffensePenalty: 'Vi phạm lần đầu: Nhắc nhở / Khiển trách bằng văn bản (Điều 35.15, 35.17, 35.18, 35.20, 35.28, 35.30)',
    repeatOffensePenalty: 'Tái phạm: Trừ 100.000đ/lần; tái phạm khi chưa hết thời hạn xóa kỷ luật: Chuyển xử lý Nhóm 2 (Điều 36.1)',
    notes: [
      'Báo cáo cố ý khai khống, sai sự thật → lỗi gian lận (xem tình huống số 8, STT 1).',
    ],
    penalties: [
      'Theo Quy định Nội bộ chung (Điều 35.15, 35.17, 35.18, 35.20, 35.28, 35.30): Khiển trách bằng văn bản đối với vi phạm lần đầu.',
      'Đề xuất: Vi phạm lần đầu: Nhắc nhở; tái phạm: Trừ 100.000đ Thưởng YTCLCV/lần vi phạm.',
      'Tái phạm khi chưa hết thời hạn xóa kỷ luật: chuyển xử lý theo Nhóm 2 (Điều 36.1).',
    ],
    situations: [
      { num: 270, text: 'Không báo kịp Tiểu đội trưởng khi gặp sự cố, khó khăn ảnh hưởng tiến độ.' },
      { num: 271, text: 'Báo cáo, xin ý kiến nhầm người không có thẩm quyền xử lý.' },
      { num: 272, text: 'Báo cáo thiếu thông tin, gây khó cho người xử lý.' },
      { num: 273, text: 'Không trả lời hoặc trả lời rất chậm khi nhận tin nhắn, cuộc gọi, Zalo giao việc.' },
      { num: 274, text: 'Tự ý dán, gỡ, xé, sửa thông báo trên bảng tin.', isKtx: true },
    ],
  },
];

export interface FlattenedRegulationSituation {
  article: RegulationArticle;
  situation: RegulationSituation;
  code: string; // e.g. "N2-STT4-#100"
  shortCode: string; // e.g. "N2·STT4 (#100)"
  isKtxRelevant: boolean;
  searchHaystack: string;
}

function normSearch(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

export const ALL_REGULATION_SITUATIONS: FlattenedRegulationSituation[] = INTERNAL_REGULATIONS.flatMap(
  article =>
    article.situations.map(situation => {
      const code = `${article.id}-#${situation.num}`;
      const shortCode = `Nhóm ${article.group} · STT ${article.stt} (#${situation.num})`;
      const isKtxRelevant = Boolean(situation.isKtx || article.scope === 'ktx');
      const searchHaystack = normSearch(
        [
          code,
          article.id,
          `nhom ${article.group}`,
          `stt ${article.stt}`,
          `#${situation.num}`,
          String(situation.num),
          article.title,
          situation.text,
          article.notes.join(' '),
          article.penalties.join(' '),
        ].join(' ')
      );
      return {
        article,
        situation,
        code,
        shortCode,
        isKtxRelevant,
        searchHaystack,
      };
    })
);

export const REGULATION_STATS = {
  totalArticles: INTERNAL_REGULATIONS.length,
  totalSituations: ALL_REGULATION_SITUATIONS.length,
  ktxSituations: ALL_REGULATION_SITUATIONS.filter(s => s.isKtxRelevant).length,
  byGroup: {
    1: INTERNAL_REGULATIONS.filter(a => a.group === 1).length,
    2: INTERNAL_REGULATIONS.filter(a => a.group === 2).length,
    3: INTERNAL_REGULATIONS.filter(a => a.group === 3).length,
  },
};

export function findArticleById(articleId?: string | null): RegulationArticle | undefined {
  if (!articleId) return undefined;
  const base = articleId.split('-#')[0];
  return INTERNAL_REGULATIONS.find(a => a.id === base);
}

export function findSituationByCode(ruleCode?: string | null): FlattenedRegulationSituation | undefined {
  if (!ruleCode) return undefined;
  return ALL_REGULATION_SITUATIONS.find(s => s.code === ruleCode);
}

export function searchRegulationSituations(
  query: string,
  options?: {
    group?: 'all' | RegulationGroup;
    ktxOnly?: boolean;
    limit?: number;
  }
): FlattenedRegulationSituation[] {
  const qNorm = normSearch(query);
  const tokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
  const group = options?.group ?? 'all';
  const ktxOnly = options?.ktxOnly ?? false;
  const limit = options?.limit ?? 300;

  const matched = ALL_REGULATION_SITUATIONS.filter(item => {
    if (group !== 'all' && item.article.group !== group) return false;
    if (ktxOnly && !item.isKtxRelevant) return false;
    if (tokens.length === 0) return true;
    return tokens.every(tok => item.searchHaystack.includes(tok));
  });

  // Prioritize exact situation number match first, then KTX-relevant matches
  if (qNorm && /^\d+$/.test(qNorm)) {
    const numTarget = parseInt(qNorm, 10);
    matched.sort((a, b) => {
      const aExact = a.situation.num === numTarget ? 0 : 1;
      const bExact = b.situation.num === numTarget ? 0 : 1;
      return aExact - bExact;
    });
  } else if (tokens.length > 0 && !ktxOnly) {
    matched.sort((a, b) => {
      if (a.isKtxRelevant !== b.isKtxRelevant) return a.isKtxRelevant ? -1 : 1;
      return a.article.group - b.article.group;
    });
  }

  return matched.slice(0, limit);
}

export function filterRegulationArticles(
  query: string,
  options?: {
    group?: 'all' | RegulationGroup;
    ktxOnly?: boolean;
  }
): Array<{ article: RegulationArticle; matchedSituations: RegulationSituation[] }> {
  const qNorm = normSearch(query);
  const tokens = qNorm ? qNorm.split(/\s+/).filter(Boolean) : [];
  const group = options?.group ?? 'all';
  const ktxOnly = options?.ktxOnly ?? false;

  const results: Array<{ article: RegulationArticle; matchedSituations: RegulationSituation[] }> = [];

  for (const article of INTERNAL_REGULATIONS) {
    if (group !== 'all' && article.group !== group) continue;
    const articleMetaHaystack = normSearch(
      `${article.id} nhom ${article.group} stt ${article.stt} ${article.title} ${article.notes.join(' ')} ${article.penalties.join(' ')}`
    );

    const eligibleSits = ktxOnly
      ? article.situations.filter(s => s.isKtx || article.scope === 'ktx')
      : article.situations;

    if (eligibleSits.length === 0) continue;

    if (tokens.length === 0) {
      results.push({ article, matchedSituations: eligibleSits });
      continue;
    }

    const articleMatches = tokens.every(tok => articleMetaHaystack.includes(tok));
    const matchedSits = eligibleSits.filter(s => {
      const hay = normSearch(`#${s.num} ${s.num} ${s.text} ${articleMetaHaystack}`);
      return tokens.every(tok => hay.includes(tok));
    });

    if (matchedSits.length > 0) {
      results.push({ article, matchedSituations: matchedSits });
    } else if (articleMatches) {
      results.push({ article, matchedSituations: eligibleSits });
    }
  }

  return results;
}
