<?php

namespace Tests\Feature;

use Tests\TestCase;

class YmirAuctionTest extends TestCase
{
    public function test_ymir_items_render_on_both_auction_pages_and_related_views(): void
    {
        $items = config('ymir');
        $this->assertSame(['11035024', '11700035', '11700034'], array_column($items, 'id'));
        $this->assertSame([2000, 400, 100], array_column($items, 'starstone'));
        $this->assertSame(['orange', 'orange', 'purple'], array_column($items, 'color'));
        foreach ($items as $item) {
            $image = file_get_contents(public_path($item['image']));
            $this->assertSame('RIFF', substr($image, 0, 4));
            $this->assertSame('WEBP', substr($image, 8, 4));
        }

        config(['titania.auction_workflow' => true]);
        foreach (['/auction', '/titaniaauction'] as $url) {
            $response = $this->get($url)->assertOk()
                ->assertSee('id="auctionYmirTab"', false)
                ->assertSee('text-info', false)
                ->assertSee('id="ymirRegisterForm"', false)
                ->assertSee('id="ymirRegistrations"', false);
            $response->assertSee('auction-tab-icon', false);
            $response->assertSee('row-cols-2 row-cols-sm-4 gap-0', false);
            foreach ($items as $item) {
                $response->assertSee('value="'.$item['id'].'"', false)
                    ->assertSee($item['image'], false)
                    ->assertSee('data-starstone="'.$item['starstone'].'"', false)
                    ->assertSee('data-color="'.$item['color'].'"', false);
            }
            $response->assertSee('images/etc/starstone.webp', false);
        }

        $this->get('/member')->assertOk()->assertSee('memberYmirHistoryContent')->assertSee('TITANIA_AUCTION_YMIR');
        $this->get('/duckrace')->assertOk()->assertSee('"category":"ymir"', false);
        $this->get('/duckresult')->assertOk()->assertSee('"category":"ymir"', false);
    }
}
