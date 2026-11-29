package es.codeurjc.infracture.demo;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import es.codeurjc.infracture.demo.ItemCache.ReadResult;
import es.codeurjc.infracture.demo.ItemController.ItemRequest;
import es.codeurjc.infracture.demo.ItemStore.Item;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.json.JsonMapper;

class ItemControllerTests {

    private static final Item ITEM_V1 = new Item(7, "item-007", 70, 1, Instant.parse("2026-11-29T10:00:00Z"));
    private static final Item ITEM_V2 = new Item(7, "updated", 99, 2, Instant.parse("2026-11-29T10:01:00Z"));

    @Test
    void updatesInDeleteWriteDeleteOrder() {
        ItemStore store = mock(ItemStore.class);
        ItemCache cache = mock(ItemCache.class);
        when(store.update(7, "updated", 99)).thenReturn(Optional.of(ITEM_V2));
        ItemController controller = new ItemController(store, Optional.of(cache));

        Item updated = controller.update(7, new ItemRequest("updated", 99));

        assertThat(updated).isEqualTo(ITEM_V2);
        InOrder order = inOrder(cache, store);
        order.verify(cache).evictOrFail(7);
        order.verify(store).update(7, "updated", 99);
        order.verify(cache).evictBestEffort(7);
    }

    @Test
    void abortsUpdateBeforeTouchingOriginWhenPreWriteInvalidationFails() {
        ItemStore store = mock(ItemStore.class);
        ItemCache cache = mock(ItemCache.class);
        doThrow(new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Cache invalidation failed"))
                .when(cache).evictOrFail(7);
        ItemController controller = new ItemController(store, Optional.of(cache));

        assertThatThrownBy(() -> controller.update(7, new ItemRequest("updated", 99)))
                .isInstanceOf(ResponseStatusException.class)
                .extracting(ex -> ((ResponseStatusException) ex).getStatusCode())
                .isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        verify(store, never()).update(anyLong(), anyString(), anyInt());
        verify(cache, never()).evictBestEffort(anyLong());
    }

    @Test
    void returnsUpdatedItemAndCountsErrorWhenPostWriteInvalidationFails() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.delete("item:orders-db:7"))
                .thenReturn(true)
                .thenThrow(new RuntimeException("Redis transient failure"));
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        ItemCache cache = new ItemCache(redis, JsonMapper.builder().build(), registry,
                "postgresql://orders-db:5432/app", 60);
        ItemStore store = mock(ItemStore.class);
        when(store.update(7, "updated", 99)).thenReturn(Optional.of(ITEM_V2));
        ItemController controller = new ItemController(store, Optional.of(cache));

        Item updated = controller.update(7, new ItemRequest("updated", 99));

        assertThat(updated).isEqualTo(ITEM_V2);
        assertThat(registry.get("infracture.cache.errors").counter().count()).isEqualTo(1.0);
    }

    @Test
    @SuppressWarnings("unchecked")
    void returnsOriginItemAndCountsErrorWhenCachePopulateFailsAfterMiss() {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        ValueOperations<String, String> values = mock(ValueOperations.class);
        when(redis.opsForValue()).thenReturn(values);
        when(values.get("item:orders-db:7")).thenReturn(null);
        doThrow(new RuntimeException("OOM")).when(values).set(anyString(), anyString(), any(Duration.class));
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        ItemCache cache = new ItemCache(redis, JsonMapper.builder().build(), registry,
                "postgresql://orders-db:5432/app", 60);
        ItemStore store = mock(ItemStore.class);
        when(store.find(7)).thenReturn(Optional.of(ITEM_V1));
        ItemController controller = new ItemController(store, Optional.of(cache));

        ResponseEntity<Item> response = controller.read(7);

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(response.getHeaders().getFirst(ItemController.CACHE_HEADER)).isEqualTo("MISS");
        assertThat(response.getBody()).isEqualTo(ITEM_V1);
        assertThat(registry.get("infracture.cache.misses").counter().count()).isEqualTo(1.0);
        assertThat(registry.get("infracture.cache.errors").counter().count()).isEqualTo(1.0);
        assertThat(registry.get("infracture.cache.hits").counter().count()).isEqualTo(0.0);
    }

    @Test
    void servesHitWithoutQueryingOrigin() {
        ItemStore store = mock(ItemStore.class);
        ItemCache cache = mock(ItemCache.class);
        when(cache.get(7)).thenReturn(ReadResult.hit(ITEM_V1));
        ItemController controller = new ItemController(store, Optional.of(cache));

        ResponseEntity<Item> response = controller.read(7);

        assertThat(response.getHeaders().getFirst(ItemController.CACHE_HEADER)).isEqualTo("HIT");
        assertThat(response.getBody()).isEqualTo(ITEM_V1);
        verify(store, never()).find(anyLong());
    }
}
