import { ArgumentsHost, BadRequestException, Catch, ExceptionFilter, HttpException, type ValidationError } from '@nestjs/common';

const defaults: Record<number, { code: string; message: string }> = {
  400: { code: 'INVALID_REQUEST', message: 'Yêu cầu không hợp lệ.' },
  401: { code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập.' },
  403: { code: 'FORBIDDEN', message: 'Bạn không có quyền thực hiện thao tác này.' },
  404: { code: 'NOT_FOUND', message: 'Không tìm thấy dữ liệu được yêu cầu.' },
  409: { code: 'CONFLICT', message: 'Thao tác xung đột với trạng thái hiện tại.' },
  429: { code: 'RATE_LIMITED', message: 'Bạn đã thử quá nhiều lần. Hãy thử lại sau.' },
  500: { code: 'INTERNAL_ERROR', message: 'Lỗi hệ thống. Vui lòng thử lại sau.' },
  503: { code: 'SERVICE_UNAVAILABLE', message: 'Một dịch vụ cần thiết đang không khả dụng.' },
};

@Catch()
export class ApiErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<{
      status(code: number): { json(data: object): void };
      setHeader(name: string, value: string): void;
    }>();
    const statusCode = error instanceof HttpException ? error.getStatus() : 500;
    const body = error instanceof HttpException ? error.getResponse() : {};
    const fallback = defaults[statusCode] ?? { code: 'REQUEST_FAILED', message: 'Không thể hoàn tất yêu cầu.' };
    const message = typeof body === 'object' && 'safeMessage' in body && typeof body.safeMessage === 'string'
      && body.safeMessage ? body.safeMessage : fallback.message;
    const code = typeof body === 'object' && 'code' in body && typeof body.code === 'string'
      && /^[A-Z][A-Z0-9_]*$/.test(body.code) ? body.code : fallback.code;
    if (statusCode === 429 && typeof body === 'object' && 'retryAfter' in body
      && typeof body.retryAfter === 'number' && Number.isSafeInteger(body.retryAfter) && body.retryAfter > 0) {
      response.setHeader('Retry-After', String(body.retryAfter));
    }
    response.status(statusCode).json({ statusCode, message, code });
  }
}

const fieldLabels: ReadonlyMap<string, string> = new Map(Object.entries({
  name: 'tên camera', rtsp_main_url: 'URL luồng nét', rtsp_sub_url: 'URL luồng nhẹ',
  username: 'tên đăng nhập camera', password: 'mật khẩu', location_group: 'mục tiêu',
  checkpoint: 'checkpoint', brand: 'hãng', enabled: 'trạng thái bật hoặc tắt', sort_order: 'thứ tự',
  stream: 'luồng cần kiểm tra', camera_id: 'mã camera', cameraId: 'mã camera',
  type: 'loại sự kiện', page: 'số trang', pageSize: 'số mục trên mỗi trang',
  current_password: 'mật khẩu hiện tại', new_password: 'mật khẩu mới',
}));

export function validationException(errors: ValidationError[]): BadRequestException {
  if (errors.some(error => Boolean(error.constraints?.whitelistValidation))) {
    return new BadRequestException({ code: 'UNKNOWN_FIELD', safeMessage: 'Yêu cầu chứa trường không được hỗ trợ.' });
  }
  const names = errors.map(error => {
    const contextLabel = Object.values(error.contexts ?? {}).find(context => typeof context?.label === 'string')?.label;
    return contextLabel ?? fieldLabels.get(error.property) ?? error.property;
  });
  return new BadRequestException({
    code: 'INVALID_FIELDS',
    safeMessage: names.length ? `Dữ liệu không hợp lệ ở: ${names.join(', ')}.` : 'Yêu cầu không hợp lệ.',
  });
}
