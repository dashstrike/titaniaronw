<div id="ymirMessage" role="status" class="alert alert-info" hidden></div>
<form id="ymirRegisterForm" class="card p-3 mb-3">
    <fieldset id="ymirFields" disabled>
        <div class="row g-3 align-items-end">
            <div class="col-12 col-xl-4">
                <label for="ymirPlayer" class="form-label">IGN</label>
                <select id="ymirPlayer" class="form-select" required><option value="">Select IGN</option></select>
            </div>
            <div class="col-12 col-xl-5">
                <label for="ymirCard" class="form-label">Ymir Item to Bid On</label>
                <select id="ymirCard" class="form-select" required>
                    <option value="">Select Ymir item</option>
                    @foreach(config('ymir') as $item)
                    <option value="{{ $item['id'] }}" data-name="{{ $item['name'] }}" data-image="{{ asset($item['image']) }}" data-starstone="{{ $item['starstone'] }}" data-starstone-image="{{ asset('images/etc/starstone.webp') }}" data-color="{{ $item['color'] }}">{{ $item['name'] }}</option>
                    @endforeach
                </select>
            </div>
            <div class="col-12 col-xl-3">
                <button type="submit" id="ymirRegister" class="btn btn-info w-100 d-inline-flex align-items-center justify-content-center"><i class="fa-solid fa-address-card lh-base me-2" aria-hidden="true"></i>Register</button>
            </div>
        </div>
    </fieldset>
</form>
@include('partials.auction-ban-form', ['prefix' => 'ymir'])
<section class="card mb-3">
    <div class="card-header d-flex align-items-center justify-content-between gap-2">
        <div><h2 class="h5 mb-1">Ymir Auction</h2><p id="ymirTotals" class="text-muted mb-0">Loading registrations...</p></div>
        <button type="button" id="ymirRefresh" class="btn btn-outline-secondary d-inline-flex align-items-center flex-shrink-0"><i class="fa-solid fa-arrows-rotate lh-base me-2" aria-hidden="true"></i>Refresh</button>
    </div>
    <div class="card-body"><div id="ymirRegistrations" class="row g-3"></div></div>
</section>
