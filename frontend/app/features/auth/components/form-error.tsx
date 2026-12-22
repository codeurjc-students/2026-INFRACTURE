// A failure that belongs to no field, such as a server that does not answer. It sits under the button.
export default function FormError({ message }: { message?: string }) {
  return (
    <div className="form-error" data-shown={Boolean(message)}>
      <p role="alert">{message}</p>
    </div>
  );
}
